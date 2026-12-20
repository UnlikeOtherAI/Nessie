import {
  commsMailSyncEnabled,
  disableCommsConnectionCapability,
  loadCommsSyncCredential,
  markCommsConnectionNeedsReauthorization,
  PRIVATE_OUTBOX_PREFIX,
} from '@nessie/team-admin'
import { authorizeCurrentCommsSync } from './comms-sync-authority.js'
import { claimCommsSync, releaseCommsSync, renewCommsSyncClaim } from './comms-sync-claim.js'
import type { PgRealtimeTransport } from '@nessie/runtime'
import { parseOrganizationId, parseUserId } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import type { Prisma } from '@prisma/client'
import { getOrCreateSyncJob, resetJobForResync, type SyncPhase } from './comms-sync-checkpoint.js'
import { persistCommsSyncPage } from './comms-sync-page.js'
import {
  ConnectorNotRegisteredError,
  isMailServiceUnavailable,
  needsReauthorization,
  listIncrementalPollingConnectors,
  resolveConnector,
  SyncCursorExpiredError,
  type SyncCheckpoint,
} from '@nessie/comms-connect'
import { COMMS_ENDPOINT_SYNC_TOPIC, COMMS_SYNC_INCREMENTAL_TOPIC, COMMS_SYNC_INCREMENTAL_SWEEP_TOPIC } from '@nessie/schemas'
import type {
  CommsIncrementalSweepJobPayload,
  CommsSyncIncrementalJobPayload,
  CommsSyncInitialJobPayload,
} from '@nessie/schemas'
import { enqueueQueueJob } from '@nessie/db'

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
  humanAuthorityAdmission?: import('@nessie/runtime').HumanAuthorityAdmission
  resolveEntitlements?: typeof import('@nessie/runtime').resolveLiveEntitlementDecision
  realtimeTransport?: Pick<PgRealtimeTransport, 'publishWs'>
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput
}

/** Safety valve so a misbehaving connector cannot loop forever inside one job. */
const MAX_PAGES_PER_RUN = 100

const DEFAULT_INCREMENTAL_SWEEP_LIMIT = 100

const loadConnection = (prisma: PrismaClient, connectionId: string) =>
  prisma.commsConnection.findUnique({
    where: { id: connectionId },
    include: { credential: true },
  })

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
  if (!(await authorizeCurrentCommsSync(deps, connection))) {
    console.warn(
      `[comms-sync] connection ${connection.id} owner is deactivated — skipping`,
    )
    return
  }

  if (!commsMailSyncEnabled(connection)) return
  const claimId = await claimCommsSync(prisma, connection.id)
  if (!claimId) throw new Error('Communications sync already in progress')
  try {
  // Connection-level native setup (including legacy initial queue jobs) is
  // arrival monitoring. Only resource-scoped imports explicitly request history.
  const nativeMail = connection.provider === 'google' || connection.provider === 'microsoft'
  if (nativeMail && !payload.resourceId) phase = 'incremental'
  if (!nativeMail && phase === 'incremental' && await prisma.commsSyncJob.findFirst({
    where: { connectionId: connection.id, resourceId: payload.resourceId ?? null,
      phase: 'history', status: { not: 'completed' } },
  })) phase = 'history'
  const { job, alreadyComplete } = await getOrCreateSyncJob(prisma, {
    connectionId: payload.connectionId,
    resourceId: payload.resourceId,
    phase,
    connection,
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
      if (!await authorizeCurrentCommsSync(deps, connection)) throw new Error('Communications owner access ended')
      const result =
        phase === 'history'
          ? await connector.runInitialSync(context, checkpoint)
          : await connector.runIncrementalSync(context, checkpoint)

      await renewCommsSyncClaim(prisma, connection.id, claimId)
      if (!await authorizeCurrentCommsSync(deps, connection)) throw new Error('Communications owner access ended')
      await persistCommsSyncPage(prisma, connection, job.id, phase, result)
      checkpoint = result.checkpoint
      // UI invalidation is non-authoritative and happens after the durable page.
      if (nativeMail && phase !== 'history' && result.events.length > 0 && deps.realtimeTransport) {
        try {
          await deps.realtimeTransport.publishWs([{ kind: 'user',
            organizationId: parseOrganizationId(connection.organizationId),
            userId: parseUserId(connection.ownerUserId),
          }], { event: 'mail.changed', data: {
            accountId: connection.id, source: connection.provider === 'google' ? 'gmail' : 'microsoft',
          } })
        } catch {
          console.warn(`[comms-sync] UI invalidation unavailable for connection ${connection.id}`)
        }
      }
      if (connection.provider === 'google' && nativeMail && phase !== 'history' && result.events.length > 0) {
        try {
          const privateEndpoints = await prisma.commsEndpoint.findMany({
            where: {
              organizationId: connection.organizationId,
              ...(connection.teamId ? { teamId: connection.teamId } : {}),
              provider: 'email',
              status: 'active',
              externalAccountId: { startsWith: PRIVATE_OUTBOX_PREFIX },
              personalOwnerUserId: connection.ownerUserId,
              address: { equals: connection.externalUserId, mode: 'insensitive' },
              streams: { some: {} },
            },
            select: { id: true },
          })
          const bucket = Math.floor(Date.now() / 10_000)
          for (const endpoint of privateEndpoints) {
            await enqueueQueueJob(prisma, {
              topic: COMMS_ENDPOINT_SYNC_TOPIC,
              payload: { endpointId: endpoint.id, reconcile: true },
              idempotencyKey: `comms-endpoint-sync:${endpoint.id}:gmail:${job.id}:${bucket}`,
            })
          }
        } catch {
          console.warn(`[comms-sync] private outbox sync nudge unavailable for connection ${connection.id}`)
        }
      }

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
        ...((nativeMail || phase === 'history') && !connection.initialSyncCompletedAt
          ? { initialSyncCompletedAt: new Date() }
          : {}),
      },
    })
  } catch (error) {
    // An expired provider cursor will never succeed on retry against the same
    // stale token: reset the checkpoint and stop (no rethrow, so
    // the queue does not retry the dead cursor).
    if (error instanceof SyncCursorExpiredError) {
      await resetJobForResync(prisma, job, connection, error)
      console.warn(
        `[comms-sync] cursor expired for connection ${connection.id} — `
          + `job ${job.id} reset for re-sync`,
      )
      return
    }
    // A credential the provider rejected cannot be salvaged by retrying with the
    // same dead token: park the connection for re-authorization, fail the job,
    // and do not rethrow.
    if (needsReauthorization(error)) {
      // The one transition that also tells the account's owner, once.
      await markCommsConnectionNeedsReauthorization(prisma, connection.id)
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
    // A Google Workspace / Cloud Identity account without Gmail enabled returns
    // HTTP 400 failedPrecondition forever: disable gmail.read so future sweeps
    // skip mail sync while leaving Calendar/Drive active, park the job, and
    // stop retrying.
    if (connection.provider === 'google' && isMailServiceUnavailable(error)) {
      await disableCommsConnectionCapability(prisma, connection.id, 'gmail.read')
      await prisma.commsSyncJob.update({
        where: { id: job.id },
        data: {
          status: 'failed',
          lastError: 'mail service is not enabled on this Google account; mail sync disabled',
        },
      })
      console.warn(
        `[comms-sync] mail service not enabled for Google connection ${connection.id} — `
          + `disabled gmail.read and parked job ${job.id}`,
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
  if (payload.provider === 'google') await deps.prisma.mailboxShareRequest.deleteMany({
    where: { expiresAt: { lte: new Date() } },
  })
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
