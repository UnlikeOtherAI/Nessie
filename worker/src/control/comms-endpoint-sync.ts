import { createHash } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { QueueRetryAfterError, resolveLiveEntitlementDecision } from '@nessie/runtime'
import { teamScope } from '@nessie/team-admin'
import {
  COMMS_ENDPOINT_SWEEP_TOPIC,
  COMMS_ENDPOINT_SYNC_TOPIC,
  resolveMailAutomationAction,
  type CommsEndpointSweepJobPayload,
  type CommsEndpointSyncJobPayload,
} from '@nessie/schemas'
import {
  authorizeCommsEndpointMonitor,
  findChannelResponder,
  CommsMailboxReadAuthorizationError,
  CommsMailboxReadUnavailableError,
  CommsMailboxSyncClaimLostError,
  CommsMailboxSyncInProgressError,
  ConnectedMailError,
  syncCommsMailboxEndpoint,
} from '@nessie/team-admin'

import {
  prepareClientsReplyAuthority,
  queueClientsReplyRun,
} from './clients-reply-run.js'

type SyncDeps = {
  prisma: PrismaClient
  realtimeTransport: Pick<import('@nessie/runtime').PgRealtimeTransport, 'publishWs'>
  encryptionSecret: Parameters<typeof syncCommsMailboxEndpoint>[2]['encryptionSecret']
  threadTokenSecret?: string
  resolveEntitlements?: typeof resolveLiveEntitlementDecision
  resolveEntitlementDeps?: import('@nessie/runtime').ResolveLiveEntitlementsDeps
  syncMailbox?: typeof syncCommsMailboxEndpoint
}

const pageLimit = 50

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
      monitorUserId: { not: null },
      mailboxConnection: { teamId: { not: null } },
      ...(payload.afterId ? { id: { gt: payload.afterId } } : {}),
    },
    orderBy: { id: 'asc' },
    take: limit + 1,
    select: { id: true, lastReconciledAt: true, mailboxConnection: { select: { pollIntervalMinutes: true } } },
  })
  const endpoints = candidates.slice(0, limit)
  for (const endpoint of endpoints) {
    const intervalMs = (endpoint.mailboxConnection?.pollIntervalMinutes ?? 10) * 60_000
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
      status: true,
      teamId: true, mailboxConnection: { select: { mailAutomationSettings: true } },
    },
  })
  if (!endpoint || !['active', 'read_only'].includes(endpoint.status)) return
  const monitorUserId = endpoint.monitorUserId
  if (!monitorUserId) return
  // Folder-range jobs are opt-in. Ordinary Inbox intake remains independent
  // of the selected wake, while a revoked folder choice stops before body reads.
  if (payload.folder && resolveMailAutomationAction(endpoint.mailboxConnection?.mailAutomationSettings,
    endpoint.teamId, [payload.folder], { automationExcluded: payload.automationExcluded }) === 'none') return
  try {
    const result = await (deps.syncMailbox ?? syncCommsMailboxEndpoint)(deps.prisma, {
      endpointId: endpoint.id,
      organizationId: endpoint.organizationId,
      actorUserId: monitorUserId,
      history: false,
      monitorOnly: true,
      reconcile: payload.reconcile,
      ...(payload.folder && payload.uidFrom && payload.uidUntil && payload.uidValidity ? {
        folder: payload.folder, uidRange: { uidFrom: payload.uidFrom, uidUntil: payload.uidUntil,
          uidValidity: payload.uidValidity }, cursor: payload.cursor, automationExcluded: payload.automationExcluded,
      } : {}),
    }, {
      prepareEligibleInbound: async () => {
        const preparedResponder = await findChannelResponder(deps.prisma, endpoint.id)
        const prepared = preparedResponder ? await prepareClientsReplyAuthority(deps.prisma, {
          endpointId: endpoint.id, agentId: preparedResponder.agentId,
        }, deps.resolveEntitlementDeps) : null
        if (prepared?.status === 'unavailable') {
          throw new QueueRetryAfterError('Clients reply authority unavailable', 60_000)
        }
        return prepared ? {
          consume: async (tx) => prepared.authority.consume(tx),
          recheck: async (tx) => {
            const current = await findChannelResponder(tx, endpoint.id)
            if (!current) return 'denied' as const
            if (!preparedResponder || current.agentId !== preparedResponder.agentId
              || current.grantorUserId !== preparedResponder.grantorUserId) {
              throw new QueueRetryAfterError('Clients responder changed during mailbox preparation', 1_000)
            }
            return prepared.authority.recheck(tx)
          },
        }
          : null
      },
      onEligibleInbound: async (tx, arrival, authority) => {
        if (authority === 'unavailable') {
          throw new QueueRetryAfterError('Clients reply authority unavailable', 60_000)
        }
        if (authority === 'allowed' || authority === 'denied') {
          await queueClientsReplyRun(tx, arrival, { agentAuthorityDecision: authority })
        }
      },
      encryptionSecret: deps.encryptionSecret,
      threadTokenSecret: deps.threadTokenSecret,
      authorizeRead: async () => {
        const monitor = await authorizeCommsEndpointMonitor(
          deps.prisma, endpoint.id, monitorUserId, deps.resolveEntitlements,
        )
        if (monitor !== 'allowed') return monitor
        return 'allowed'
      },
    })
    if (result.importedThreads > 0 || result.importedMessages > 0 || result.createdIdentityIds.length > 0) {
      await deps.realtimeTransport.publishWs([teamScope(endpoint.organizationId, endpoint.teamId)], {
        event: 'comms.contacts.updated', data: {},
      })
    }
    if (result.continuationNeeded && result.nextCursor) {
      const cursorDigest = createHash('sha256').update(result.nextCursor).digest('hex')
      await enqueueQueueJob(deps.prisma, {
        topic: COMMS_ENDPOINT_SYNC_TOPIC,
        payload: payload.folder
          ? { ...payload, reconcile: false, cursor: result.nextCursor } : { endpointId: endpoint.id },
        idempotencyKey: `comms-endpoint-sync:${endpoint.id}:continue:${cursorDigest}`,
      })
    }
  } catch (error) {
    if (error instanceof CommsMailboxReadAuthorizationError) return
    if (error instanceof CommsMailboxReadUnavailableError) throw error
    if (error instanceof CommsMailboxSyncInProgressError) throw error
    if (error instanceof CommsMailboxSyncClaimLostError) return
    if (error instanceof ConnectedMailError && error.code === 'NEEDS_REAUTHORIZATION') return
    if (payload.folder && error instanceof ConnectedMailError && error.code === 'STALE_CURSOR') return
    if (error instanceof Error && error.message === 'COMMS_ENDPOINT_NOT_AVAILABLE') return
    throw error
  }
}
