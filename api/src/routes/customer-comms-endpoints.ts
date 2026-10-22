import type { FastifyInstance } from 'fastify'
import { enqueueQueueJob } from '@nessie/db'
import {
  COMMS_META_HISTORY_TOPIC,
  CommsEndpointEnrollInputSchema,
  CommsEndpointListResponseSchema,
  CommsEndpointSchema,
  isAdminActor,
} from '@nessie/schemas'
import {
  authorizeCommsEndpointReader, captureCommsSourceAuthority,
  prepareTeamMembershipSnapshot, consumeTeamMembershipSnapshot,
  claimCommsEndpointHealth,
  CommsMailboxReadAuthorizationError,
  CommsMailboxReadUnavailableError,
  CommsMailboxSyncClaimLostError,
  CommsMailboxSyncInProgressError,
  syncCommsMailboxEndpoint,
} from '@nessie/team-admin'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { eligibleCommsAssignees, visibleCommsTeamIds } from '../services/comms/access.js'
import { findManagedCommsEndpoint } from '../services/comms/endpoint-manager.js'
import { commsEndpointRecord, commsEndpointRecordInclude } from '../services/comms/endpoint-record.js'
import { createContactServiceDeps } from '../services/comms/contacts/deps.js'
import { evaluateSuggestionsForNewIdentities, viewerOrigin } from '../services/comms/contacts/suggestions.js'
import { deepCrmConnectionFor } from './comms/customer-read.js'
import { requireMailMutationRequest } from './connected-mail.js'
import type { RouteDeps } from './types.js'

const IdParamsSchema = z.object({ id: z.string().uuid() }).strict()
const GrantParamsSchema = IdParamsSchema.extend({ userId: z.string().uuid() }).strict()
const SyncInputSchema = z.object({ history: z.boolean() }).strict()
const GrantInputSchema = z.object({
  role: z.enum(['responder', 'manager']),
}).strict()
const RemoveGrantInputSchema = z.object({ remove: z.literal(true) }).strict()
const MonitorInputSchema = z.object({ monitorUserId: z.string().uuid() }).strict()
const ActivateInputSchema = z.object({
  priorSenderStoppedAt: z.string().datetime(),
  handoverReference: z.string().trim().min(8).max(500),
}).strict()

export const registerCustomerCommsEndpointRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  const { prisma, requireActorContext, requireUserActor } = deps
  // A person's sync names new contacts: their sender names are claimed with
  // this API's embedding model and the person's origin, and their HubSpot
  // evidence is read under the team's token (contact-identities/suggestions.md §2).
  const contacts = createContactServiceDeps({
    sourceAuthority: { humanAuthority: deps.humanAuthority, assuranceResolver: deps.uoaAssuranceResolver },
    personDisplays:deps.personDisplays,
    prisma,
    encryptionKeyRing: deps.encryptionKeyRing,
    deepCrm: deepCrmConnectionFor(deps),
    embeddingModel: deps.sharedModelClient?.embeddingModel ?? null,
  })
  const manageable = (actor: Parameters<typeof visibleCommsTeamIds>[1], id: string) =>
    findManagedCommsEndpoint(prisma, actor, id)

  app.get('/api/comms/endpoints', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const teamIds = await visibleCommsTeamIds(prisma, actor)
    const endpoints = await prisma.commsEndpoint.findMany({
      where: {
        organizationId: actor.tenant.organizationId,
        teamId: { in: teamIds },
      },
      include: commsEndpointRecordInclude(actor.actor.actorId),
      orderBy: { label: 'asc' },
    })
    const availableMailboxes = isAdminActor(actor)
      ? await prisma.mailboxConnection.findMany({
        where: {
          organizationId: actor.tenant.organizationId,
          teamId: { in: teamIds },
          commsEndpoint: null,
        },
        select: { id: true, label: true, address: true, teamId: true },
        orderBy: { label: 'asc' },
      })
      : []
    const viewer = { isAdmin: isAdminActor(actor) }
    return createApiResponse(CommsEndpointListResponseSchema.parse({
      endpoints: endpoints.map((endpoint) => commsEndpointRecord(endpoint, viewer)),
      availableMailboxes: availableMailboxes.map((mailbox) => ({
        id: mailbox.id,
        label: mailbox.label,
        address: mailbox.address,
        teamId: mailbox.teamId,
      })),
    }))
  })

  app.get('/api/comms/endpoints/:id', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const teamIds = await visibleCommsTeamIds(prisma, actor)
    const endpoint = await prisma.commsEndpoint.findFirst({ where: {
      id: params.id, organizationId: actor.tenant.organizationId, teamId: { in: teamIds },
    }, include: commsEndpointRecordInclude(actor.actor.actorId) })
    if (!endpoint) return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    return createApiResponse(CommsEndpointSchema.parse(commsEndpointRecord(endpoint, { isAdmin: isAdminActor(actor) })))
  })

  app.post('/api/comms/endpoints', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    if (!isAdminActor(actor)) {
      return sendApiError(reply, 403, 'FORBIDDEN', 'Only an administrator can enrol a shared mailbox')
    }
    const input = parseInput(CommsEndpointEnrollInputSchema, request.body, reply)
    if (!input) return reply
    const mailbox = await prisma.mailboxConnection.findFirst({
      where: {
        id: input.mailboxConnectionId,
        organizationId: actor.tenant.organizationId,
        teamId: { not: null },
      },
    })
    if (!mailbox?.teamId) {
      return sendApiError(reply, 404, 'NOT_FOUND', 'Shared mailbox not found')
    }
    const teamId = mailbox.teamId
    const teamIds = await visibleCommsTeamIds(prisma, actor)
    if (!teamIds.includes(teamId)) {
      return sendApiError(reply, 403, 'FORBIDDEN', 'Join this team before enrolling its mailbox')
    }
    const endpoint = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${mailbox.id}))`
      const existing = await tx.commsEndpoint.findUnique({
        where: { mailboxConnectionId: mailbox.id },
      })
      if (existing) return existing
      const created = await tx.commsEndpoint.create({ data: {
        organizationId: actor.tenant.organizationId,
        teamId,
        provider: 'email',
        externalAccountId: mailbox.id,
        mailboxConnectionId: mailbox.id,
        label: mailbox.label,
        address: mailbox.address,
        monitorUserId: actor.actor.actorId,
        monitorAuthorizationOrigin: await captureCommsSourceAuthority(tx, {
          organizationId: actor.tenant.organizationId, teamId, userId: actor.actor.actorId,
        }, actor),
        // Enrollment starts with read-only history. Sending authority is a
        // separate account cutover, after its prior sender is stopped.
        status: 'read_only',
        grants: { create: {
          userId: actor.actor.actorId,
          role: 'manager',
          grantedByUserId: actor.actor.actorId,
        } },
      } })
      await tx.commsActivity.create({ data: {
        organizationId: actor.tenant.organizationId,
        endpointId: created.id,
        actorUserId: actor.actor.actorId,
        kind: 'endpoint_enrolled',
        detail: { mailboxConnectionId: mailbox.id },
      } })
      return created
    })
    return createApiResponse({ id: endpoint.id })
  })

  app.post('/api/comms/endpoints/:id/sync', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const body = parseInput(SyncInputSchema, request.body, reply)
    if (!params || !body) return reply
    const teamIds = await visibleCommsTeamIds(prisma, actor)
    const endpoint = await prisma.commsEndpoint.findFirst({
      where: {
        id: params.id,
        organizationId: actor.tenant.organizationId,
        teamId: { in: teamIds },
      },
    })
    if (!endpoint) return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    const manager = await manageable(actor, endpoint.id)
    if (!manager) return sendApiError(reply, 403, 'SYNC_FORBIDDEN', 'Endpoint manager access is required')
    if (endpoint.provider === 'web') {
      // A visitor's message is stored the moment it is written; there is nothing to fetch.
      return sendApiError(reply, 409, 'PROVIDER_UNSUPPORTED', 'A website chat has nothing to sync')
    }
    if (endpoint.provider === 'facebook' || endpoint.provider === 'instagram') {
      // Recent conversations are imported by the worker; the channel page
      // reads `catching_up` until the job ends.
      if (endpoint.status === 'disconnected' || manager.metaPageConnection?.status !== 'active') {
        return sendApiError(reply, 409, 'CONNECTION_NOT_ACTIVE', 'Reconnect this channel first')
      }
      await claimCommsEndpointHealth(prisma, { endpointId: endpoint.id, next: 'catching_up' })
      await enqueueQueueJob(prisma, {
        topic: COMMS_META_HISTORY_TOPIC,
        payload: { endpointId: endpoint.id },
        idempotencyKey: `comms-meta-history:${endpoint.id}:manual:${Math.floor(Date.now() / 60_000)}`,
      })
      return createApiResponse({ queued: true })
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
        authorizeRead: () => authorizeCommsEndpointReader(
          prisma, endpoint.id, actor.actor.actorId,
        ),
        contactNames: { embeddingModel: contacts.embeddingModel, origin: viewerOrigin(actor) },
      })
      const { createdIdentityIds, ...imported } = result
      await evaluateSuggestionsForNewIdentities(contacts, actor, createdIdentityIds)
      return createApiResponse(imported)
    } catch (error) {
      if (error instanceof CommsMailboxSyncInProgressError) {
        return sendApiError(reply, 409, 'SYNC_IN_PROGRESS', 'A mailbox refresh is already running')
      }
      if (error instanceof CommsMailboxSyncClaimLostError) {
        return sendApiError(reply, 409, 'SYNC_SUPERSEDED', 'A newer mailbox refresh took over')
      }
      if (error instanceof CommsMailboxReadAuthorizationError) {
        return sendApiError(reply, 403, 'SYNC_FORBIDDEN', 'Your mailbox access changed; reconnect or ask a manager')
      }
      if (error instanceof CommsMailboxReadUnavailableError) {
        return sendApiError(reply, 503, 'SYNC_UNAVAILABLE', 'Mailbox authorization is temporarily unavailable')
      }
      return sendApiError(reply, 502, 'MAILBOX_SYNC_FAILED', 'Mailbox refresh failed')
    }
  })

  app.get('/api/comms/endpoints/:id/grants', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const endpoint = await manageable(actor, params.id)
    if (!endpoint) return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    const grants = await prisma.commsEndpointGrant.findMany({
      where: { endpointId: endpoint.id },
      orderBy: { createdAt: 'asc' },
    })
    const users = await prisma.user.findMany({
      where: { id: { in: grants.map((grant) => grant.userId) } },
      select: { id: true, displayName: true },
    })
    const labels = new Map(users.map((user) => [user.id, user.displayName]))
    return createApiResponse({
      grants: grants.map((grant) => ({
        userId: grant.userId,
        displayName: labels.get(grant.userId) ?? 'Unknown member',
        role: grant.role,
      })),
      monitorUserId: endpoint.monitorUserId,
      canManage: true,
    })
  })

  app.get('/api/comms/endpoints/:id/grant-candidates', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const endpoint = await manageable(actor, params.id)
    if (!endpoint) return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    const users = await eligibleCommsAssignees(prisma, actor, [endpoint.teamId], deps.uoaIdentityDirectory)
    return createApiResponse({ users })
  })

  app.put('/api/comms/endpoints/:id/grants/:userId', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(GrantParamsSchema, request.params, reply, 'params')
    const input = parseInput(GrantInputSchema, request.body, reply)
    if (!params || !input) return reply
    const endpoint = await manageable(actor, params.id)
    if (!endpoint) return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    const eligible = await eligibleCommsAssignees(prisma, actor, [endpoint.teamId], deps.uoaIdentityDirectory)
    if (!eligible.some((user) => user.id === params.userId)) {
      return sendApiError(reply, 409, 'MEMBER_NOT_ELIGIBLE', 'Choose a current member of this team')
    }
    const grant = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${endpoint.id}))`
      const previous = await tx.commsEndpointGrant.findUnique({
        where: { endpointId_userId: { endpointId: endpoint.id, userId: params.userId } },
      })
      if (previous?.role === 'manager' && input.role === 'responder') {
        const managers = await tx.commsEndpointGrant.count({
          where: { endpointId: endpoint.id, role: 'manager' },
        })
        if (managers <= 1) return null
      }
      const updated = await tx.commsEndpointGrant.upsert({
        where: { endpointId_userId: { endpointId: endpoint.id, userId: params.userId } },
        update: { role: input.role, grantedByUserId: actor.actor.actorId },
        create: {
          endpointId: endpoint.id,
          userId: params.userId,
          role: input.role,
          grantedByUserId: actor.actor.actorId,
        },
      })
      await tx.commsConversation.updateMany({
        where: { streams: { some: { stream: { endpointId: endpoint.id } } } },
        data: { sendFenceRevision: { increment: 1 }, revision: { increment: 1 } },
      })
      await tx.commsActivity.create({ data: {
        organizationId: actor.tenant.organizationId,
        endpointId: endpoint.id,
        actorUserId: actor.actor.actorId,
        kind: 'grant_changed',
        detail: { userId: params.userId, from: previous?.role ?? null, to: input.role },
      } })
      return updated
    })
    if (!grant) {
      return sendApiError(reply, 409, 'MANAGER_REQUIRED', 'Keep at least one endpoint manager')
    }
    return createApiResponse({ userId: grant.userId, role: grant.role })
  })

  app.delete('/api/comms/endpoints/:id/grants/:userId', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(GrantParamsSchema, request.params, reply, 'params')
    const input = parseInput(RemoveGrantInputSchema, request.body, reply)
    if (!params || !input) return reply
    const endpoint = await manageable(actor, params.id)
    if (!endpoint) return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    const removed = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${endpoint.id}))`
      const current = await tx.commsEndpoint.findUniqueOrThrow({
        where: { id: endpoint.id }, select: { monitorUserId: true },
      })
      if (current.monitorUserId === params.userId) return 'monitor'
      const target = await tx.commsEndpointGrant.findUnique({
        where: { endpointId_userId: { endpointId: endpoint.id, userId: params.userId } },
      })
      if (!target) return 'absent'
      if (target.role === 'manager') {
        const managers = await tx.commsEndpointGrant.count({
          where: { endpointId: endpoint.id, role: 'manager' },
        })
        if (managers <= 1) return 'last_manager'
      }
      await tx.commsEndpointGrant.delete({ where: { id: target.id } })
      await tx.commsConversation.updateMany({
        where: { streams: { some: { stream: { endpointId: endpoint.id } } } },
        data: { sendFenceRevision: { increment: 1 }, revision: { increment: 1 } },
      })
      await tx.commsActivity.create({ data: {
        organizationId: actor.tenant.organizationId,
        endpointId: endpoint.id,
        actorUserId: actor.actor.actorId,
        kind: 'grant_changed',
        detail: { userId: params.userId, from: target.role, to: null },
      } })
      return 'removed'
    })
    if (removed === 'monitor') {
      return sendApiError(reply, 409, 'MONITOR_REQUIRED', 'Choose another monitor first')
    }
    if (removed === 'last_manager') {
      return sendApiError(reply, 409, 'MANAGER_REQUIRED', 'Keep at least one endpoint manager')
    }
    return createApiResponse({ removed: true })
  })

  app.patch('/api/comms/endpoints/:id/monitor', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(MonitorInputSchema, request.body, reply)
    if (!params || !input) return reply
    const endpoint = await manageable(actor, params.id)
    if (!endpoint) return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    const grant = await prisma.commsEndpointGrant.findUnique({
      where: {
        endpointId_userId: { endpointId: endpoint.id, userId: input.monitorUserId },
      },
    })
    if (grant?.role !== 'manager') {
      return sendApiError(reply, 409, 'MONITOR_GRANT_REQUIRED', 'Grant this member manager access first')
    }
    const eligible = await eligibleCommsAssignees(prisma, actor, [endpoint.teamId], deps.uoaIdentityDirectory)
    if (!eligible.some((user) => user.id === input.monitorUserId)) {
      return sendApiError(reply, 409, 'MONITOR_NOT_ELIGIBLE', 'Choose a current team member')
    }
    const targetMembership = actor.actionContext.uoaIdentity
      ? await prepareTeamMembershipSnapshot(prisma, actor, deps.uoaAssuranceResolver) : null
    const changed = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${endpoint.id}))`
      if (targetMembership && !(await consumeTeamMembershipSnapshot(tx, targetMembership, {
        organizationId: actor.tenant.organizationId, teamId: endpoint.teamId,
      })).some(member => member.userId === input.monitorUserId && ['owner', 'admin'].includes(member.role))) return false
      const currentGrant = await tx.commsEndpointGrant.findUnique({
        where: { endpointId_userId: {
          endpointId: endpoint.id, userId: input.monitorUserId,
        } }, select: { role: true },
      })
      if (currentGrant?.role !== 'manager') return false
      await tx.commsEndpoint.update({
        where: { id: endpoint.id },
        data: {
          monitorUserId: input.monitorUserId,
          monitorAuthorityRevision: { increment: 1 },
          monitorAuthorizationOrigin: await captureCommsSourceAuthority(tx, {
            organizationId: actor.tenant.organizationId, teamId: endpoint.teamId, userId: actor.actor.actorId,
          }, actor),
          syncHealthCode: 'not_synced',
          lastSyncAttemptAt: null,
          lastSyncError: null,
        },
      })
      await tx.commsActivity.create({ data: {
        organizationId: actor.tenant.organizationId,
        endpointId: endpoint.id,
        actorUserId: actor.actor.actorId,
        kind: 'monitor_changed',
        detail: { fromUserId: endpoint.monitorUserId, toUserId: input.monitorUserId },
      } })
      return true
    })
    if (!changed) {
      return sendApiError(reply, 409, 'MONITOR_GRANT_REQUIRED', 'Grant this member manager access first')
    }
    return createApiResponse({ monitorUserId: input.monitorUserId })
  })

  app.post('/api/comms/endpoints/:id/activate', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(ActivateInputSchema, request.body, reply)
    if (!params || !input) return reply
    const endpoint = await manageable(actor, params.id)
    if (!endpoint) return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    if (endpoint.provider !== 'email') {
      // The handover form is for a mailbox moving off another sender; a
      // Facebook or Instagram channel turns replies on with its own switch,
      // and a website chat sends from the moment it is created.
      return sendApiError(reply, 409, 'PROVIDER_UNSUPPORTED', endpoint.provider === 'web'
        ? 'A website chat replies from the moment it is created'
        : 'Use the replies switch for this channel')
    }
    const stoppedAt = new Date(input.priorSenderStoppedAt)
    if (stoppedAt.getTime() > Date.now()
      || endpoint.mailboxConnection?.status !== 'active'
      || !endpoint.historyCompleteAt || !endpoint.lastSyncedAt
      || Date.now() - endpoint.lastSyncedAt.getTime() > 24 * 60 * 60 * 1000
      || !endpoint.monitorUserId) {
      return sendApiError(reply, 409, 'HANDOVER_NOT_READY', 'Complete history sync, name a monitor and verify the account')
    }
    const monitor = await prisma.commsEndpointGrant.findUnique({
      where: {
        endpointId_userId: { endpointId: endpoint.id, userId: endpoint.monitorUserId },
      },
    })
    if (!monitor) {
      return sendApiError(reply, 409, 'MONITOR_GRANT_REQUIRED', 'The monitor needs response access')
    }
    const eligible = await eligibleCommsAssignees(prisma, actor, [endpoint.teamId], deps.uoaIdentityDirectory)
    if (!eligible.some((user) => user.id === endpoint.monitorUserId)) {
      return sendApiError(reply, 409, 'MONITOR_NOT_ELIGIBLE', 'The monitor no longer belongs to this team')
    }
    await prisma.$transaction(async (tx) => {
      await tx.commsEndpoint.update({
        where: { id: endpoint.id },
        data: {
          status: 'active',
          priorSenderStoppedAt: stoppedAt,
          handoverReference: input.handoverReference,
          senderActivatedByUserId: actor.actor.actorId,
          senderActivatedAt: new Date(),
        },
      })
      await tx.commsConversation.updateMany({
        where: { streams: { some: { stream: { endpointId: endpoint.id } } } },
        data: { sendFenceRevision: { increment: 1 }, revision: { increment: 1 } },
      })
      await tx.commsActivity.create({ data: {
        organizationId: actor.tenant.organizationId,
        endpointId: endpoint.id,
        actorUserId: actor.actor.actorId,
        kind: 'sender_activated',
        detail: { priorSenderStoppedAt: stoppedAt.toISOString(),
          handoverReference: input.handoverReference },
      } })
    })
    return createApiResponse({ activated: true })
  })
}
