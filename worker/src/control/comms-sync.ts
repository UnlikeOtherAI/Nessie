import { authorizeMailEvents, commsMailSyncEnabled, loadCommsSyncCredential } from '@nessie/team-admin'
import { claimCommsSync, releaseCommsSync, renewCommsSyncClaim } from './comms-sync-claim.js'
import type { PgRealtimeTransport } from '@nessie/runtime'
import { parseOrganizationId, parseUserId } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import type { Prisma } from '@prisma/client'
import { mailArrivalReceipt } from './comms-mail-receipt.js'
import { dispatchEmailArrivals } from './comms-arrival-triggers.js'
import {
  ConnectorNotRegisteredError,
  needsReauthorization,
  listIncrementalPollingConnectors,
  resolveConnector,
  SyncCursorExpiredError,
  type SyncCheckpoint,
} from '@nessie/comms-connect'
import { COMMS_SYNC_INCREMENTAL_TOPIC, COMMS_SYNC_INCREMENTAL_SWEEP_TOPIC } from '@nessie/schemas'
import type {
  CommsIncrementalSweepJobPayload,
  CommsSyncIncrementalJobPayload,
  CommsSyncInitialJobPayload,
} from '@nessie/schemas'
import { enqueueQueueJob } from '@nessie/db'
import {
  persistNormalizedEvents,
  recordSubscriptions,
} from './comms-persistence.js'

/**
 * The Individual Communications Connector sync worker. Providers plug into the
 * shared `@nessie/comms-connect` registry later; until then these handlers load
 * a connection, resolve its connector (failing cleanly with a typed error when
 * none is registered), page through the sync phase, persist normalized events
 * idempotently, and advance the resumable `CommsSyncJob` checkpoint after every
 * page. See docs/plans/2026-07-21-individual-communications-connector.md.
 */

export type CommsSyncDeps = {
  prisma: PrismaClient
  resolveEntitlements?: typeof import('@nessie/runtime').resolveLiveEntitlementDecision
  realtimeTransport?: Pick<PgRealtimeTransport, 'publishWs'>
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput
}

/** Safety valve so a misbehaving connector cannot loop forever inside one job. */
const MAX_PAGES_PER_RUN = 100

const DEFAULT_INCREMENTAL_SWEEP_LIMIT = 100

/**
 * Overlap subtracted from `lastSuccessfulSyncAt` when seeding the bounded
 * re-sync window after a cursor expiry, so nothing near the boundary is missed.
 */
const CURSOR_RESYNC_OVERLAP_MS = 24 * 60 * 60 * 1000

type SyncPhase = 'history' | 'incremental'

/**
 * Recover from an expired provider cursor: drop the dead cursor, move the job
 * back into a bounded `history` back-fill seeded from the last successful sync
 * (minus a 1-day overlap when known), and mark it `pending` so the next run
 * resumes it instead of retrying the stale token forever.
 */
const resetJobForBoundedResync = async (
  prisma: PrismaClient,
  jobId: string,
  lastSuccessfulSyncAt: Date | null,
  error: SyncCursorExpiredError,
): Promise<void> => {
  const seededOldest = lastSuccessfulSyncAt
    ? new Date(lastSuccessfulSyncAt.getTime() - CURSOR_RESYNC_OVERLAP_MS)
    : null
  await prisma.commsSyncJob.update({
    where: { id: jobId },
    data: {
      phase: 'history',
      cursor: null,
      status: 'pending',
      oldestImportedAt: seededOldest,
      newestImportedAt: null,
      lastError: error.message,
    },
  })
}

const loadConnection = (prisma: PrismaClient, connectionId: string) =>
  prisma.commsConnection.findUnique({
    where: { id: connectionId },
    include: { credential: true },
  })

/**
 * A connection whose owner is no longer an active member of its organisation
 * must stop syncing immediately. This is the same "is the user still active"
 * gate the per-request API auth (`api/src/lib/server-context.ts`) and the
 * scheduled-trigger poller (`assertTriggerExecutionOriginTenant`) already
 * enforce; without it, a deactivated or removed maintainer's Slack/Gmail would
 * keep importing into Nessie long after their access was revoked.
 */
const isConnectionOwnerActive = async (
  deps: CommsSyncDeps,
  connection: { organizationId: string; ownerUserId: string; teamId: string },
): Promise<boolean> => {
  const decision = await authorizeMailEvents(deps.prisma, { organizationId: connection.organizationId,
    userId: connection.ownerUserId, teamId: connection.teamId }, deps.resolveEntitlements)
  if (decision === 'unavailable') throw new Error('Live mail authority unavailable')
  return decision === 'allowed'
}

/**
 * Resume the newest non-terminal sync job for this (connection, resource,
 * phase), or start a fresh one. A completed history back-fill is left alone; an
 * incremental job always continues from the newest job's cursor.
 */
const getOrCreateSyncJob = async (
  prisma: PrismaClient,
  params: { connectionId: string; resourceId?: string; phase: SyncPhase },
): Promise<{ job: Prisma.CommsSyncJobGetPayload<object>; alreadyComplete: boolean }> => {
  const latest = await prisma.commsSyncJob.findFirst({
    where: {
      connectionId: params.connectionId,
      resourceId: params.resourceId ?? null,
      phase: params.phase,
    },
    orderBy: { createdAt: 'desc' },
  })

  if (params.phase === 'history' && latest?.status === 'completed') {
    return { job: latest, alreadyComplete: true }
  }

  if (latest && latest.status !== 'completed') {
    const job = await prisma.commsSyncJob.update({
      where: { id: latest.id },
      data: { status: 'running' },
    })
    return { job, alreadyComplete: false }
  }

  const baseline = !latest && params.phase === 'incremental'
    ? await prisma.commsSyncJob.findFirst({
      where: { connectionId: params.connectionId, phase: 'history', status: 'completed' },
      orderBy: { createdAt: 'desc' },
    }) : null
  const watchBaseline = !latest && !baseline && params.phase === 'incremental'
    ? await prisma.commsSubscription.findFirst({
      where: { connectionId: params.connectionId, provider: 'google', status: 'active' },
      orderBy: { createdAt: 'asc' }, select: { clientState: true },
    }) : null
  const job = await prisma.commsSyncJob.create({
    data: {
      connectionId: params.connectionId,
      resourceId: params.resourceId ?? null,
      phase: params.phase,
      status: 'running',
      cursor: latest?.cursor ?? baseline?.cursor
        ?? (watchBaseline?.clientState ? JSON.stringify({ historyId: watchBaseline.clientState }) : null),
      oldestImportedAt: latest?.oldestImportedAt ?? null,
      newestImportedAt: latest?.newestImportedAt ?? null,
    },
  })
  return { job, alreadyComplete: false }
}

const checkpointFromJob = (
  job: Prisma.CommsSyncJobGetPayload<object>,
): SyncCheckpoint => ({
  cursor: job.cursor ?? undefined,
  oldestImportedAt: job.oldestImportedAt?.toISOString(),
  newestImportedAt: job.newestImportedAt?.toISOString(),
})

const runSyncPhase = async (
  deps: CommsSyncDeps,
  payload: { connectionId: string; resourceId?: string; reconcile?: boolean },
  phase: SyncPhase,
): Promise<void> => {
  const { prisma, encryptionSecret } = deps
  const connection = await loadConnection(prisma, payload.connectionId)
  if (!connection) {
    console.warn(`[comms-sync] connection ${payload.connectionId} not found`)
    return
  }
  if (connection.status !== 'active') {
    console.warn(`[comms-sync] connection ${connection.id} is disconnected — skipping`)
    return
  }
  if (!(await isConnectionOwnerActive(deps, connection))) {
    console.warn(
      `[comms-sync] connection ${connection.id} owner is deactivated — skipping`,
    )
    return
  }

  if (!commsMailSyncEnabled(connection)) return
  const claimId = await claimCommsSync(prisma, connection.id)
  if (!claimId) throw new Error('Communications sync already in progress')
  try {
  if (phase === 'incremental' && !connection.initialSyncCompletedAt
    && (connection.provider === 'microsoft' || (connection.provider === 'google'
      && !await prisma.commsSubscription.findFirst({
        where: { connectionId: connection.id, provider: 'google', status: 'active' }, select: { id: true },
      })))) phase = 'history'
  if (phase === 'incremental' && await prisma.commsSyncJob.findFirst({
    where: { connectionId: connection.id, phase: 'history', status: { not: 'completed' } },
  })) phase = 'history'
  const { job, alreadyComplete } = await getOrCreateSyncJob(prisma, {
    connectionId: payload.connectionId,
    resourceId: payload.resourceId,
    phase,
  })
  if (alreadyComplete) {
    return
  }

  let connector
  try {
    connector = resolveConnector(connection.provider)
  } catch (error) {
    if (error instanceof ConnectorNotRegisteredError) {
      await prisma.commsSyncJob.update({
        where: { id: job.id },
        data: { status: 'failed', lastError: error.message },
      })
      console.warn(`[comms-sync] ${error.message} — job ${job.id} parked`)
      return
    }
    throw error
  }

  const context = await loadCommsSyncCredential(prisma, { connectionId: connection.id, encryptionSecret })

  try {
    let checkpoint = checkpointFromJob(job)
    let completed = false
    for (let page = 0; page < MAX_PAGES_PER_RUN; page += 1) {
      await renewCommsSyncClaim(prisma, connection.id, claimId)
      const result =
        phase === 'history'
          ? await connector.runInitialSync(context, checkpoint)
          : await connector.runIncrementalSync(context, checkpoint)

      await renewCommsSyncClaim(prisma, connection.id, claimId)
      if (!(await isConnectionOwnerActive(deps, connection))) throw new Error('Communications owner access ended')
      const persisted = await persistNormalizedEvents(
        prisma,
        { connectionId: connection.id, organizationId: connection.organizationId },
        connection.provider === 'google' || connection.provider === 'microsoft'
          ? result.events.map(mailArrivalReceipt) : result.events,
      )
      // Only the incremental path fires arrival triggers. The history back-fill
      // inserts a whole mailbox, and a trigger per historical email would be a
      // thousand runs for an automation somebody set up expecting one.
      if (phase !== 'history' && result.events.length > 0 && deps.realtimeTransport
        && (connection.provider === 'google' || connection.provider === 'microsoft')) {
        await deps.realtimeTransport.publishWs([{ kind: 'user',
          organizationId: parseOrganizationId(connection.organizationId),
          userId: parseUserId(connection.ownerUserId),
        }], 'mail.changed', { accountId: connection.id, source: connection.provider === 'google' ? 'gmail' : 'microsoft' })
      }
      if (phase !== 'history' && persisted.inserted > 0) {
        const originals = new Map(result.events.map((event) => [event.canonicalMessageId, event]))
        await dispatchEmailArrivals(prisma, connection, persisted.insertedEvents
          .flatMap((receipt) => {
            const original = originals.get(receipt.canonicalMessageId)
            return original ? [original] : []
          }))
      }
      if (result.subscriptions?.length) {
        await recordSubscriptions(prisma, connection, result.subscriptions)
      }

      checkpoint = result.checkpoint
      // Advance the resumable checkpoint after every page so a failure resumes
      // instead of restarting.
      await prisma.commsSyncJob.update({
        where: { id: job.id },
        data: {
          cursor: checkpoint.cursor ?? null,
          oldestImportedAt: checkpoint.oldestImportedAt
            ? new Date(checkpoint.oldestImportedAt)
            : null,
          newestImportedAt: checkpoint.newestImportedAt
            ? new Date(checkpoint.newestImportedAt)
            : null,
          status: 'running',
        },
      })

      if (!result.hasMore) {
        completed = true
        break
      }
    }

    if (!completed) {
      throw new Error(
        `[comms-sync] page limit reached for ${connection.provider}; retry from checkpoint`,
      )
    }

    await prisma.commsSyncJob.update({
      where: { id: job.id },
      data: { status: 'completed', lastError: null },
    })
    await prisma.commsConnection.update({
      where: { id: connection.id },
      data: {
        lastSuccessfulSyncAt: new Date(),
        ...(payload.reconcile ? { lastMailReconciledAt: new Date() } : {}),
        ...(phase === 'history' && !connection.initialSyncCompletedAt
          ? { initialSyncCompletedAt: new Date() }
          : {}),
      },
    })
  } catch (error) {
    // An expired provider cursor will never succeed on retry against the same
    // stale token: reset the job to a bounded re-sync and stop (no rethrow, so
    // the queue does not retry the dead cursor).
    if (error instanceof SyncCursorExpiredError) {
      await resetJobForBoundedResync(
        prisma,
        job.id,
        connection.lastSuccessfulSyncAt,
        error,
      )
      console.warn(
        `[comms-sync] cursor expired for connection ${connection.id} — `
          + `job ${job.id} reset for bounded re-sync`,
      )
      return
    }
    // A credential the provider rejected cannot be salvaged by retrying with the
    // same dead token: park the connection for re-authorization, fail the job,
    // and do not rethrow.
    if (needsReauthorization(error)) {
      await prisma.commsConnection.update({
        where: { id: connection.id },
        data: { status: 'needs_reauthorization' },
      })
      await prisma.commsSyncJob.update({
        where: { id: job.id },
        data: {
          status: 'failed',
          lastError: 'credential rejected by provider; reauthorization required',
        },
      })
      console.warn(
        `[comms-sync] connection ${connection.id} needs reauthorization — `
          + `job ${job.id} failed`,
      )
      return
    }
    // Persist the failure but rethrow so the queue retries; the stored cursor
    // makes the retry resume rather than restart.
    await prisma.commsSyncJob.update({
      where: { id: job.id },
      data: {
        status: 'failed',
        retryCount: { increment: 1 },
        lastError: error instanceof Error ? error.message : String(error),
      },
    })
    throw error
  }
  } finally { await releaseCommsSync(prisma, connection.id, claimId) }
}

export const executeCommsInitialSyncJob = (
  deps: CommsSyncDeps,
  payload: CommsSyncInitialJobPayload,
): Promise<void> => runSyncPhase(deps, payload, 'history')

export const executeCommsIncrementalSyncJob = (
  deps: CommsSyncDeps,
  payload: CommsSyncIncrementalJobPayload,
): Promise<void> => runSyncPhase(deps, payload, 'incremental')

/**
 * Reconcile every active mail connection on its own cadence, independently
 * of webhook activity. A connector must explicitly opt into this lane.
 */
export const executeCommsIncrementalSweepJob = async (
  deps: Pick<CommsSyncDeps, 'prisma'>,
  payload: CommsIncrementalSweepJobPayload,
): Promise<void> => {
  const polling = listIncrementalPollingConnectors().find(
    (connector) => connector.provider === payload.provider,
  )
  if (!polling) return
  const limit = payload.limit ?? DEFAULT_INCREMENTAL_SWEEP_LIMIT
  const candidates = await deps.prisma.commsConnection.findMany({
    where: {
      provider: payload.provider,
      status: 'active',
      ...(payload.afterId ? { id: { gt: payload.afterId } } : {}),
    },
    orderBy: { id: 'asc' },
    // Read one extra row so a full page only queues a continuation when a
    // later connection really exists; no first-page account can starve.
    take: limit + 1,
    select: { id: true, lastMailReconciledAt: true, pollIntervalMinutes: true,
      provider: true, grantedScopes: true, disabledCapabilities: true },
  })
  const connections = candidates.slice(0, limit)
  for (const connection of connections) {
    if (!commsMailSyncEnabled(connection)) continue
    const intervalMs = (connection.pollIntervalMinutes ?? 10) * 60_000
    if (connection.lastMailReconciledAt && Date.now() - connection.lastMailReconciledAt.getTime() < intervalMs) continue
    await enqueueQueueJob(deps.prisma, {
      topic: COMMS_SYNC_INCREMENTAL_TOPIC,
      payload: { connectionId: connection.id, reconcile: true },
      idempotencyKey:
        `comms-poll-incremental:${payload.provider}:${connection.id}:${payload.bucket}`,
    })
  }
  const last = connections.at(-1)
  if (candidates.length > limit && last) {
    await enqueueQueueJob(deps.prisma, {
      topic: COMMS_SYNC_INCREMENTAL_SWEEP_TOPIC,
      payload: {
        provider: payload.provider,
        bucket: payload.bucket,
        afterId: last.id,
        limit,
      },
      idempotencyKey:
        `comms-incremental-sweep:${payload.provider}:${payload.bucket}:${last.id}`,
    })
  }
}

export { renewCommsSubscriptions } from './comms-subscriptions.js'
