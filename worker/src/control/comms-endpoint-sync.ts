import { createHash } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { resolveLiveEntitlementDecision } from '@nessie/runtime'
import {
  COMMS_ENDPOINT_SWEEP_TOPIC,
  COMMS_ENDPOINT_SYNC_TOPIC,
  type CommsEndpointSweepJobPayload,
  type CommsEndpointSyncJobPayload,
} from '@nessie/schemas'
import {
  authorizeCommsEndpointMonitor,
  authorizeCommsMailboxAgent,
  findChannelResponder,
  CommsMailboxReadAuthorizationError,
  CommsMailboxReadUnavailableError,
  CommsMailboxSyncClaimLostError,
  CommsMailboxSyncInProgressError,
  ConnectedMailError,
  syncCommsMailboxEndpoint,
} from '@nessie/team-admin'

import { queueClientsReplyRun } from './clients-reply-run.js'

type SyncDeps = {
  prisma: PrismaClient
  encryptionSecret: Parameters<typeof syncCommsMailboxEndpoint>[2]['encryptionSecret']
  threadTokenSecret?: string
  resolveEntitlements?: typeof resolveLiveEntitlementDecision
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
    select: { id: true },
  })
  const endpoints = candidates.slice(0, limit)
  for (const endpoint of endpoints) {
    await enqueueQueueJob(prisma, {
      topic: COMMS_ENDPOINT_SYNC_TOPIC,
      payload: { endpointId: endpoint.id },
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
    },
  })
  if (!endpoint || !['active', 'read_only'].includes(endpoint.status)) return
  const monitorUserId = endpoint.monitorUserId
  if (!monitorUserId) return
  const responder = await findChannelResponder(deps.prisma, endpoint.id)
  const responderAuthorized = responder !== null && await authorizeCommsMailboxAgent(deps.prisma, {
    endpointId: endpoint.id, agentId: responder.agentId, sending: true,
  })
  try {
    const result = await (deps.syncMailbox ?? syncCommsMailboxEndpoint)(deps.prisma, {
      endpointId: endpoint.id,
      organizationId: endpoint.organizationId,
      actorUserId: monitorUserId,
      history: false,
      monitorOnly: true,
    }, {
      onEligibleInbound: async (tx, arrival) => {
        if (responderAuthorized) await queueClientsReplyRun(tx, arrival)
      },
      encryptionSecret: deps.encryptionSecret,
      threadTokenSecret: deps.threadTokenSecret,
      authorizeRead: () => authorizeCommsEndpointMonitor(
        deps.prisma, endpoint.id, monitorUserId, deps.resolveEntitlements,
      ),
    })
    if (result.continuationNeeded && result.nextCursor) {
      const cursorDigest = createHash('sha256').update(result.nextCursor).digest('hex')
      await enqueueQueueJob(deps.prisma, {
        topic: COMMS_ENDPOINT_SYNC_TOPIC,
        payload: { endpointId: endpoint.id },
        idempotencyKey: `comms-endpoint-sync:${endpoint.id}:continue:${cursorDigest}`,
      })
    }
  } catch (error) {
    if (error instanceof CommsMailboxReadAuthorizationError) return
    if (error instanceof CommsMailboxReadUnavailableError) throw error
    if (error instanceof CommsMailboxSyncClaimLostError
      || error instanceof CommsMailboxSyncInProgressError) return
    if (error instanceof ConnectedMailError && error.code === 'NEEDS_REAUTHORIZATION') return
    if (error instanceof Error && error.message === 'COMMS_ENDPOINT_NOT_AVAILABLE') return
    throw error
  }
}
