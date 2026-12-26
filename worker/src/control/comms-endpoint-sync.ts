import { createHash } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { resolveLiveEntitlementDecision } from '@nessie/runtime'
import { teamScope } from '@nessie/team-admin'
import {
  COMMS_ENDPOINT_SWEEP_TOPIC,
  COMMS_ENDPOINT_SYNC_TOPIC,
  resolveMailAutomationAction,
  type CommsEndpointSweepJobPayload,
  type CommsEndpointSyncJobPayload,
} from '@nessie/schemas'
import {
  prepareCommsEndpointMonitor, CommsSourceAuthorityError,
  prepareCommsMailboxAgentAuthority,
  findChannelResponder,
  isPrivateOutboxBinding,
  PRIVATE_OUTBOX_PREFIX,
  CommsMailboxReadAuthorizationError,
  CommsMailboxReadUnavailableError,
  CommsMailboxSyncClaimLostError,
  CommsMailboxSyncInProgressError,
  ConnectedMailError,
  syncCommsMailboxEndpoint,
  syncPrivateOutboxEndpointReplies,
} from '@nessie/team-admin'

import { queueClientsReplyRun, prepareClientsReplyAuthority } from './clients-reply-run.js'

type SyncDeps = {
  prisma: PrismaClient
  humanAuthorityAdmission?: import('@nessie/runtime').HumanAuthorityAdmission
  assuranceResolver?: import('@nessie/runtime').UoaAssuranceResolver
  realtimeTransport: Pick<import('@nessie/runtime').PgRealtimeTransport, 'publishWs'>
  encryptionSecret: Parameters<typeof syncCommsMailboxEndpoint>[2]['encryptionSecret']
  threadTokenSecret?: string
  resolveEntitlements?: typeof resolveLiveEntitlementDecision
  syncMailbox?: typeof syncCommsMailboxEndpoint
  syncPrivateOutbox?: typeof syncPrivateOutboxEndpointReplies
}

const pageLimit = 50
const PRIVATE_OUTBOX_POLL_INTERVAL_MS = 60_000

/** Fan out one bounded endpoint page; queue keys coalesce worker replicas. */
export const sweepCommsEndpoints = async (
  prisma: PrismaClient,
  payload: CommsEndpointSweepJobPayload,
): Promise<void> => {
  const limit = payload.limit ?? pageLimit
  const candidates = await prisma.commsEndpoint.findMany({
    where: {
      provider: 'email',
      status: { in: ['active', 'read_only'] },
      ...(payload.afterId ? { id: { gt: payload.afterId } } : {}),
      OR: [
        {
          monitorUserId: { not: null },
          OR: [{ mailboxConnection: { teamId: { not: null } } },
            { audience: 'team', gmailConnectionId: { not: null }, gmailProviderAccountId: { not: null } }],
        },
        {
          status: 'active',
          externalAccountId: { startsWith: PRIVATE_OUTBOX_PREFIX },
          personalOwnerUserId: { not: null },
          streams: { some: {} },
        },
      ],
    },
    orderBy: { id: 'asc' },
    take: limit + 1,
    select: {
      id: true,
      externalAccountId: true,
      lastReconciledAt: true,
      mailboxConnection: { select: { pollIntervalMinutes: true } },
    },
  })
  const endpoints = candidates.slice(0, limit)
  for (const endpoint of endpoints) {
    const intervalMs = isPrivateOutboxBinding(endpoint.externalAccountId)
      ? PRIVATE_OUTBOX_POLL_INTERVAL_MS
      : (endpoint.mailboxConnection?.pollIntervalMinutes ?? 10) * 60_000
    if (endpoint.lastReconciledAt && Date.now() - endpoint.lastReconciledAt.getTime() < intervalMs) continue
    await enqueueQueueJob(prisma, {
      topic: COMMS_ENDPOINT_SYNC_TOPIC,
      payload: { endpointId: endpoint.id, reconcile: true },
      idempotencyKey: `comms-endpoint-sync:${endpoint.id}:${payload.bucket}`,
    })
  }
  const last = endpoints.at(-1)
  if (last && candidates.length > limit) {
    await enqueueQueueJob(prisma, {
      topic: COMMS_ENDPOINT_SWEEP_TOPIC,
      payload: { bucket: payload.bucket, afterId: last.id, limit },
      idempotencyKey: `comms-endpoint-sweep:${payload.bucket}:${last.id}`,
    })
  }
}

export const syncEnrolledCommsEndpoint = async (
  deps: SyncDeps,
  payload: CommsEndpointSyncJobPayload,
): Promise<void> => {
  const endpoint = await deps.prisma.commsEndpoint.findUnique({
    where: { id: payload.endpointId },
    select: {
      id: true, organizationId: true, monitorUserId: true,
      externalAccountId: true, personalOwnerUserId: true,
      status: true,
      teamId: true, mailboxConnection: { select: { mailAutomationSettings: true } },
    },
  })
  if (!endpoint || !['active', 'read_only'].includes(endpoint.status)) return
  if (isPrivateOutboxBinding(endpoint.externalAccountId)) {
    if (endpoint.status !== 'active' || !endpoint.personalOwnerUserId) return
    try {
      const result = await (deps.syncPrivateOutbox ?? syncPrivateOutboxEndpointReplies)(deps.prisma, {
        endpointId: endpoint.id,
        organizationId: endpoint.organizationId,
      }, {
        encryptionSecret: deps.encryptionSecret,
        threadTokenSecret: deps.threadTokenSecret,
      })
      if (result.importedMessages > 0 || result.createdIdentityIds.length > 0) {
        await deps.realtimeTransport.publishWs([teamScope(endpoint.organizationId, endpoint.teamId)], {
          event: 'comms.contacts.updated', data: {},
        })
      }
    } catch (error) {
      if (error instanceof ConnectedMailError
        && ['NEEDS_REAUTHORIZATION', 'NOT_FOUND', 'CAPABILITY_UNSUPPORTED'].includes(error.code)) {
        return
      }
      throw error
    }
    return
  }
  const monitorUserId = endpoint.monitorUserId
  if (!monitorUserId) return
  // Folder-range jobs are opt-in. Ordinary Inbox intake remains independent
  // of the selected wake, while a revoked folder choice stops before body reads.
  if (payload.folder && resolveMailAutomationAction(endpoint.mailboxConnection?.mailAutomationSettings,
    endpoint.teamId, [payload.folder], { automationExcluded: payload.automationExcluded }) === 'none') return
  let replyAuthority: Awaited<ReturnType<typeof prepareClientsReplyAuthority>> | undefined
  let authorizedResponder: { agentId: string; grantorUserId: string } | null = null
  try {
    const result = await (deps.syncMailbox ?? syncCommsMailboxEndpoint)(deps.prisma, {
      endpointId: endpoint.id,
      organizationId: endpoint.organizationId,
      actorUserId: monitorUserId,
      history: payload.history === true,
      monitorOnly: true,
      reconcile: payload.reconcile,
      ...(payload.folder && payload.uidFrom && payload.uidUntil && payload.uidValidity ? {
        folder: payload.folder, uidRange: { uidFrom: payload.uidFrom, uidUntil: payload.uidUntil,
          uidValidity: payload.uidValidity }, cursor: payload.cursor, automationExcluded: payload.automationExcluded,
      } : {}),
    }, {
      onEligibleInbound: async (tx, arrival) => {
        const current = await findChannelResponder(tx, endpoint.id)
        if (current && authorizedResponder && current.agentId === authorizedResponder.agentId
          && current.grantorUserId === authorizedResponder.grantorUserId) {
          await queueClientsReplyRun(tx, arrival, { authority: replyAuthority })
        }
      },
      sourceAuthority: { humanAuthority: deps.humanAuthorityAdmission, assuranceResolver: deps.assuranceResolver },
      encryptionSecret: deps.encryptionSecret,
      threadTokenSecret: deps.threadTokenSecret,
      authorizeRead: async () => {
        try {
        const sourceDeps = { humanAuthority: deps.humanAuthorityAdmission, assuranceResolver: deps.assuranceResolver }
        const monitor = await (await prepareCommsEndpointMonitor(deps.prisma, endpoint.id, sourceDeps))(deps.prisma)
        if (monitor !== 'allowed') return monitor
        const responder = await findChannelResponder(deps.prisma, endpoint.id)
        const authority = responder ? await (await prepareCommsMailboxAgentAuthority(deps.prisma, {
          endpointId: endpoint.id, agentId: responder.agentId, sending: true,
        }, sourceDeps))(deps.prisma) : 'denied'
        authorizedResponder = authority === 'allowed' ? responder : null
        replyAuthority = authorizedResponder
          ? await prepareClientsReplyAuthority(deps.prisma, endpoint.id, sourceDeps) : undefined
        // Keep the receipt job retryable if the delegation authority could not be read.
        return authority === 'unavailable' ? 'unavailable' : 'allowed'
        } catch (error) {
          if (error instanceof CommsSourceAuthorityError) return error.status
          throw error
        }
      },
    })
    if (result.importedThreads > 0 || result.importedMessages > 0 || result.createdIdentityIds.length > 0) {
      await deps.realtimeTransport.publishWs([teamScope(endpoint.organizationId, endpoint.teamId)], {
        event: 'comms.contacts.updated', data: {},
      })
    }
    if ((result.continuationNeeded || payload.history) && result.nextCursor) {
      const cursorDigest = createHash('sha256').update(result.nextCursor).digest('hex')
      await enqueueQueueJob(deps.prisma, {
        topic: COMMS_ENDPOINT_SYNC_TOPIC,
        payload: payload.folder
          ? { ...payload, reconcile: false, cursor: result.nextCursor } : { endpointId: endpoint.id,
            ...(payload.history ? { history: true } : {}) },
        idempotencyKey: `comms-endpoint-sync:${endpoint.id}:continue:${payload.history ? 'history:' : ''}${cursorDigest}`,
      })
    }
  } catch (error) {
    // Recorded on the channel as needing its owner's access again; retrying cannot restore it.
    if (error instanceof CommsMailboxReadAuthorizationError) return
    if (error instanceof CommsSourceAuthorityError && error.status === 'denied') return
    if (error instanceof CommsMailboxReadUnavailableError) throw error
    if (error instanceof CommsMailboxSyncInProgressError) throw error
    if (error instanceof CommsMailboxSyncClaimLostError) return
    if (error instanceof ConnectedMailError && error.code === 'NEEDS_REAUTHORIZATION') return
    if (payload.folder && error instanceof ConnectedMailError && error.code === 'STALE_CURSOR') return
    if (error instanceof Error && error.message === 'COMMS_ENDPOINT_NOT_AVAILABLE') return
    throw error
  }
}
