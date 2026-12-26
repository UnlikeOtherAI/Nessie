import type { PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { COMMS_META_HISTORY_TOPIC, CommsEndpointListResponseSchema, CommsEndpointSchema, isAdminActor,
  type CommsEndpointEnrollInputSchema } from '@nessie/schemas'
import {
  PRIVATE_OUTBOX_PREFIX, authorizeCommsEndpointReader, claimCommsEndpointHealth, CommsMailboxReadAuthorizationError,
  CommsMailboxReadUnavailableError, CommsMailboxSyncClaimLostError, CommsMailboxSyncInProgressError,
  syncCommsMailboxEndpoint,
} from '@nessie/team-admin'
import type { z } from 'zod'

import type { AuthorizedActionContext } from '@nessie/schemas'
import type { RouteDeps } from '../../routes/types.js'
import { CommsChannelError } from './channel-error.js'
import { visibleCommsEndpointWhere, visibleCommsTeamIds } from './access.js'
import type { SyncInputSchema } from './channel-inputs.js'
import { enrollMailbox } from './enroll-mailbox.js'
import { findManagedCommsEndpoint } from './endpoint-manager.js'
import { commsEndpointRecord, commsEndpointRecordInclude } from './endpoint-record.js'
import { readWhatsAppTemplateConfig } from './whatsapp-templates/client.js'
import { createContactServiceDeps } from './contacts/deps.js'
import { evaluateSuggestionsForNewIdentities, viewerOrigin } from './contacts/suggestions.js'
import { deepCrmConnectionFor } from './customer-provider-resolution.js'

const visibleMailboxWhere = async (prisma: PrismaClient, actor: AuthorizedActionContext) => ({
  organizationId: actor.tenant.organizationId,
  teamId: { in: await visibleCommsTeamIds(prisma, actor) },
  ...(isAdminActor(actor)
    ? { OR: [{ clientsOnly: false }, { createdByUserId: actor.actor.actorId }] }
    : { clientsOnly: true, createdByUserId: actor.actor.actorId }),
})

export const listAvailableChannelMailboxes = async (prisma: PrismaClient, actor: AuthorizedActionContext) => {
  const mailboxes = await prisma.mailboxConnection.findMany({
    where: { ...await visibleMailboxWhere(prisma, actor), commsEndpoint: null },
    select: { id: true, label: true, address: true, teamId: true, clientsOnly: true },
    orderBy: { label: 'asc' },
  })
  return { availableMailboxes: mailboxes.map(({ clientsOnly, ...mailbox }) =>
    ({ ...mailbox, ...(clientsOnly ? { clientsOnly: true as const } : {}) })) }
}

const endpointDirectoryRow = (actor: AuthorizedActionContext, endpoint: Parameters<typeof commsEndpointRecord>[0]) => ({
  ...CommsEndpointSchema.parse(commsEndpointRecord(endpoint, {
    isAdmin: isAdminActor(actor), userId: actor.actor.actorId,
    whatsAppApproval: readWhatsAppTemplateConfig(process.env).status === 'configured',
  })),
  role: endpoint.grants[0]?.role ?? null,
})

/** A personal channel shared with the team is listed once, as the Team channel it became. */
const listedChannelWhere = async (prisma: PrismaClient, actor: AuthorizedActionContext) => ({
  ...await visibleCommsEndpointWhere(prisma, actor), promotedToEndpointId: null,
  externalAccountId: { not: { startsWith: PRIVATE_OUTBOX_PREFIX } },
})

export const listClientsChannelDetails = async (prisma: PrismaClient, actor: AuthorizedActionContext) => {
  const endpoints = await prisma.commsEndpoint.findMany({
    where: await listedChannelWhere(prisma, actor),
    include: commsEndpointRecordInclude(actor.actor.actorId),
    orderBy: { label: 'asc' },
  })
  return { channels: endpoints.map(endpoint => endpointDirectoryRow(actor, endpoint)) }
}

export const listChannelDirectory = async (prisma: PrismaClient, actor: AuthorizedActionContext) => {
  const [{ channels }, mailboxes] = await Promise.all([
    listClientsChannelDetails(prisma, actor),
    listAvailableChannelMailboxes(prisma, actor),
  ])
  return CommsEndpointListResponseSchema.parse({
    endpoints: channels,
    ...mailboxes,
  })
}

export const getClientsChannel = async (prisma: PrismaClient, actor: AuthorizedActionContext, endpointId: string) => {
  const endpoint = await prisma.commsEndpoint.findFirst({
    where: { ...await listedChannelWhere(prisma, actor), id: endpointId },
    include: commsEndpointRecordInclude(actor.actor.actorId),
  })
  if (!endpoint) throw new CommsChannelError(404, 'NOT_FOUND', 'Endpoint not found')
  return endpointDirectoryRow(actor, endpoint)
}

/** Shared channel discovery for a person's live selected-team Clients scope. */
export const listClientsChannels = async (prisma: PrismaClient, actor: AuthorizedActionContext) => {
  const endpoints = await prisma.commsEndpoint.findMany({
    orderBy: { label: 'asc' },
    select: { address: true, grants: { select: { role: true }, where: { userId: actor.actor.actorId } },
      id: true, label: true, provider: true, status: true },
    where: await listedChannelWhere(prisma, actor),
  })
  return { channels: endpoints.map(({ grants, ...endpoint }) => ({ ...endpoint, role: grants[0]?.role ?? null })) }
}

export const enrollClientsChannel = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  input: z.infer<typeof CommsEndpointEnrollInputSchema>,
) => {
  const mailbox = await prisma.mailboxConnection.findFirst({
    where: {
      id: input.mailboxConnectionId,
      ...await visibleMailboxWhere(prisma, actor),
    },
  })
  if (!mailbox?.teamId) {
    throw new CommsChannelError(404, 'NOT_FOUND', 'Shared mailbox not found')
  }
  if (mailbox.clientsOnly && (mailbox.status !== 'active' || !mailbox.lastVerifiedAt)) {
    throw new CommsChannelError(409, 'CONNECTION_NOT_ACTIVE', 'Verify the mailbox before adding it to Clients')
  }
  const teamId = mailbox.teamId
  const endpoint = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${mailbox.id}))`
    const existing = await tx.commsEndpoint.findUnique({
      where: { mailboxConnectionId: mailbox.id },
      include: { grants: { where: { userId: actor.actor.actorId }, select: { id: true } } },
    })
    if (existing) return existing.grantRequired && existing.grants.length === 0 ? null : existing
    return enrollMailbox(tx, actor, teamId, mailbox, { grantRequired: mailbox.clientsOnly })
  })
  if (!endpoint) throw new CommsChannelError(404, 'NOT_FOUND', 'Endpoint not found')
  return { id: endpoint.id }
}

/** Sync now reads as the signed-in manager. A stored monitor belongs only to the background sweep. */
export const authorizeManualMailboxRefresh = async (
  deps: Pick<RouteDeps, 'prisma' | 'humanAuthority'>, actor: AuthorizedActionContext, endpointId: string,
) => {
  const { organizationId, teamId } = actor.tenant
  if (actor.actor.actorType !== 'user' || !teamId) return 'denied' as const
  const userId = actor.actor.actorId
  return authorizeCommsEndpointReader(deps.prisma, endpointId, userId, async (_db, scope) => {
    if (scope.organizationId !== organizationId || scope.userId !== userId) return { status: 'denied' }
    return deps.humanAuthority({ organizationId, teamId, userId, uoaIdentity: actor.actionContext.uoaIdentity })
  }, false, teamId)
}

export const createChannelSync = (deps: Pick<RouteDeps, 'prisma' | 'authSecret' | 'config' | 'deepCrmMcpIdentity'
  | 'encryptionKeyRing' | 'humanAuthority' | 'personDisplays' | 'sharedModelClient' | 'uoaAssuranceResolver'>) => {
  const { prisma } = deps
  // A person's sync names new contacts: their sender names are claimed with
  // this API's embedding model and the person's origin, and their HubSpot
  // evidence is read under the team's token (contact-identities/suggestions.md §2).
  const contacts = createContactServiceDeps({
    sourceAuthority: { humanAuthority: deps.humanAuthority, assuranceResolver: deps.uoaAssuranceResolver },
    personDisplays: deps.personDisplays,
    prisma,
    encryptionKeyRing: deps.encryptionKeyRing,
    deepCrm: deepCrmConnectionFor(deps),
    embeddingModel: deps.sharedModelClient?.embeddingModel ?? null,
  })
  return async (actor: AuthorizedActionContext, endpointId: string, body: z.infer<typeof SyncInputSchema>) => {
    const endpoint = await prisma.commsEndpoint.findFirst({
      where: {
        ...await visibleCommsEndpointWhere(prisma, actor),
        id: endpointId,
      },
    })
    if (!endpoint) throw new CommsChannelError(404, 'NOT_FOUND', 'Endpoint not found')
    const manager = await findManagedCommsEndpoint(prisma, actor, endpoint.id)
    if (!manager) throw new CommsChannelError(403, 'SYNC_FORBIDDEN', 'Endpoint manager access is required')
    if (endpoint.provider === 'web') {
      // A visitor's message is stored the moment it is written; there is nothing to fetch.
      throw new CommsChannelError(409, 'PROVIDER_UNSUPPORTED', 'A website chat has nothing to sync')
    }
    if (endpoint.provider === 'facebook' || endpoint.provider === 'instagram') {
      // Recent conversations are imported by the worker; the channel page
      // reads `catching_up` until the job ends.
      if (endpoint.status === 'disconnected' || manager.metaPageConnection?.status !== 'active') {
        throw new CommsChannelError(409, 'CONNECTION_NOT_ACTIVE', 'Reconnect this channel first')
      }
      await claimCommsEndpointHealth(prisma, { endpointId: endpoint.id, next: 'catching_up' })
      await enqueueQueueJob(prisma, {
        topic: COMMS_META_HISTORY_TOPIC,
        payload: { endpointId: endpoint.id },
        idempotencyKey: `comms-meta-history:${endpoint.id}:manual:${Math.floor(Date.now() / 60_000)}`,
      })
      return { queued: true }
    }
    try {
      const result = await syncCommsMailboxEndpoint(prisma, {
        endpointId: endpoint.id,
        organizationId: actor.tenant.organizationId,
        actorUserId: actor.actor.actorId,
        history: body.history,
        monitorOnly: false,
      }, {
        encryptionSecret: deps.encryptionKeyRing,
        threadTokenSecret: deps.authSecret,
        sourceAuthority: { humanAuthority: deps.humanAuthority, assuranceResolver: deps.uoaAssuranceResolver },
        authorizeRead: () => authorizeManualMailboxRefresh(deps, actor, endpoint.id),
        contactNames: { embeddingModel: contacts.embeddingModel, origin: viewerOrigin(actor) },
      })
      const { createdIdentityIds, ...imported } = result
      await evaluateSuggestionsForNewIdentities(contacts, actor, createdIdentityIds)
      return imported
    } catch (error) {
      if (error instanceof CommsMailboxSyncInProgressError) {
        throw new CommsChannelError(409, 'SYNC_IN_PROGRESS', 'A mailbox refresh is already running')
      }
      if (error instanceof CommsMailboxSyncClaimLostError) {
        throw new CommsChannelError(409, 'SYNC_SUPERSEDED', 'A newer mailbox refresh took over')
      }
      if (error instanceof CommsMailboxReadAuthorizationError) {
        throw new CommsChannelError(403, 'SYNC_FORBIDDEN', 'Your mailbox access changed; reconnect or ask a manager')
      }
      if (error instanceof CommsMailboxReadUnavailableError) {
        throw new CommsChannelError(503, 'SYNC_UNAVAILABLE', 'Mailbox authorization is temporarily unavailable')
      }
      throw new CommsChannelError(502, 'MAILBOX_SYNC_FAILED', 'Mailbox refresh failed')
    }
  }
}
