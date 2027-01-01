/**
 * Dashboard data-source refresh.
 *
 * One source has one cache serving every viewer, so viewing a dashboard never
 * causes an outbound request — N viewers cause zero extra fetches. Refresh
 * happens here, and only here.
 *
 * This calls the same `fetchDashboardSource` + `normalizeDashboardDocument` the
 * API's probe calls, differing only in that it persists. There is no second
 * fetch path and no second transform, which is what keeps the egress controls
 * (IP pinning, zero redirects, identity encoding, size caps) impossible to
 * bypass by adding a code path.
 *
 * Scheduling reuses the existing queue and a `nextRunAt`/`claimedAt` claim in
 * the same shape as the trigger poller — no second scheduler, and no
 * AgentTrigger row, so refreshing a chart never spins an agent or spends a
 * token.
 */

import type { PrismaClient } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import {
  prepareDashboardSourceAuthority, consumeDashboardSourceAuthority,
  DashboardFetchError,
  DashboardNormalizeError,
  DashboardServiceError,
  fetchDashboardSource,
  normalizeDashboardDocument,
  type DashboardEgressPolicy,
} from '@nessie/dashboard'
import type { DashboardOutputColumn } from '@nessie/schemas'
import {
  exponentialBackoffMs,
  type HumanAuthorityAdmission,
  type FileService,
  type LedgerAttribution,
  type PgRealtimeTransport,
} from '@nessie/runtime'

export type DashboardRefreshDeps = {
  prisma: PrismaClient
  humanAuthorityAdmission?: HumanAuthorityAdmission
  fileService: FileService
  fetchDeps?: Parameters<typeof fetchDashboardSource>[2]
  egressPolicy: DashboardEgressPolicy
  /** Resolves a `secret_dashboard_*` ref. Server-side only, never returned. */
  resolveCredential: (ref: string) => Promise<string | null>
  realtimeTransport?: Pick<PgRealtimeTransport, 'publishWs'>
}

export type DashboardRefreshPayload = { sourceId: string; authorityEpochId?: string; attemptId?: string }

/**
 * The worker is the actor; the source authority is who it is done for, so
 * per-user storage totals stay attributed to whoever owns the credential.
 */
const attributionFor = (organizationId: string, userId: string | null): LedgerAttribution => ({
  actorId: 'worker.dashboard-refresh',
  actorType: 'system',
  organizationId,
  systemComponent: 'worker.dashboard-refresh',
  userId,
})

/** Capped exponential backoff: 1m, 2m, 4m … up to six hours. */
const backoffMs = (consecutiveFailures: number): number =>
  exponentialBackoffMs({
    attempt: Math.min(consecutiveFailures, 9),
    baseMs: 60_000,
    capMs: 6 * 60 * 60 * 1000,
  })

const nextRunAfterSuccess = (intervalMinutes: number | null): Date | null =>
  intervalMinutes ? new Date(Date.now() + intervalMinutes * 60_000) : null

/** The health one failed attempt leaves: its claim released and the next run backed off. */
const failureHealth = (
  source: { consecutiveFailures: number; refreshMode: string },
  code: string,
) => {
  const failures = source.consecutiveFailures + 1
  return {
    lastAttemptAt: new Date(),
    lastErrorCode: code,
    consecutiveFailures: failures,
    claimedAt: null,
    nextRunAt: source.refreshMode === 'interval'
      ? new Date(Date.now() + backoffMs(failures))
      : null,
  }
}

const publishDashboardsUsingSource = async (
  deps: DashboardRefreshDeps,
  sourceId: string,
  organizationId: string,
): Promise<void> => {
  if (!deps.realtimeTransport) return
  const widgets = await deps.prisma.dashboardWidget.findMany({
    where: {
      organizationId,
      sourceId,
      dashboard: { archivedAt: null, project: { archivedAt: null } },
    },
    select: {
      dashboard: { select: { id: true, revision: true } },
    },
  })
  const dashboards = new Map<string, number>()
  for (const widget of widgets) {
    dashboards.set(widget.dashboard.id, widget.dashboard.revision)
  }
  await Promise.all([...dashboards].map(([dashboardId, revision]) =>
    deps.realtimeTransport!.publishWs([{ kind: 'dashboard', dashboardId }], {
      event: 'dashboard.updated',
      data: { dashboardId, revision },
    }).catch(() => undefined),
  ))
}

/**
 * Retention: keep the newest 50 datasets per source, and never delete one a
 * frozen widget snapshot still points at — a quotation in a message or a page
 * must stay readable after the live data has moved on.
 */
const pruneOldDatasets = async (
  deps: DashboardRefreshDeps,
  sourceId: string,
  organizationId: string,
): Promise<void> => {
  const keep = await deps.prisma.dashboardDataset.findMany({
    where: { sourceId, organizationId },
    orderBy: { fetchedAt: 'desc' },
    take: 50,
    select: { id: true },
  })
  const keepIds = keep.map((row) => row.id)

  const stale = await deps.prisma.dashboardDataset.findMany({
    where: {
      sourceId,
      organizationId,
      id: { notIn: keepIds },
      snapshots: { none: {} },
      archivedProjectWidgets: { none: {} },
    },
    select: { id: true, attachmentId: true },
    take: 25,
  })

  for (const dataset of stale) {
    // The FileService is the only place attachment bytes are removed, so the
    // storage ledger stays correct.
    await deps.fileService
      .delete(dataset.attachmentId, organizationId, attributionFor(organizationId, null))
      .catch(() => undefined)
    await deps.prisma.dashboardDataset.delete({ where: { id: dataset.id } }).catch(() => undefined)
  }
}

export const refreshDashboardDataSource = async (
  deps: DashboardRefreshDeps,
  payload: DashboardRefreshPayload,
): Promise<'refreshed' | 'not_modified' | 'failed' | 'skipped'> => {
  const { prisma } = deps
  const source = await prisma.dashboardDataSource.findFirst({
    where: { id: payload.sourceId, archivedAt: null, kind: 'http', teamId: { not: null } },
  })
  // A source deleted or archived between enqueue and execution: cancel quietly
  // rather than fetching on behalf of something that no longer exists.
  if (!source) return 'skipped'

  // `kind: http` is an invariant, but the columns became nullable to model
  // self-contained static sources. Keep an old/corrupt HTTP row from turning
  // into an accidental request with fabricated endpoint fields.
  if (!source.origin || !source.path || !source.transform) return 'skipped'

  // A queued claim binds its exact immutable epoch. It cannot adopt a reconnect.
  if (!payload.authorityEpochId || !payload.attemptId || !source.claimedAt
    || payload.authorityEpochId !== source.currentAuthorityEpochId
    || payload.attemptId !== source.refreshAttemptId) return 'skipped'
  // Sources can serve several projects, and an unattached source can still be
  // previewed. Pause only when every existing consumer is in a project archive.
  const consumers = await prisma.dashboardWidget.findMany({ where: { sourceId: source.id },
    select: { dashboard: { select: { project: { select: { archivedAt: true } } } } } })
  if (consumers.length > 0 && consumers.every((widget) => widget.dashboard.project.archivedAt)) {
    await prisma.dashboardDataSource.updateMany({ where: { id: source.id,
      refreshAttemptId: payload.attemptId, currentAuthorityEpochId: payload.authorityEpochId,
      archivedAt: null }, data: { claimedAt: null,
      nextRunAt: source.refreshMode === 'interval'
        ? new Date(Date.now() + (source.intervalMinutes ?? 60) * 60_000) : null } })
    return 'skipped'
  }
  let authority
  try {
    authority = await prepareDashboardSourceAuthority(prisma, source, { admission: deps.humanAuthorityAdmission })
  } catch (error) {
    // A fault in reading the authority is the queue's to retry. A refusal is an
    // answer: the saved access is gone until somebody saves the source again,
    // so it settles like any other failed refresh and backs off. Throwing it
    // kept the claim, and the sweep took the source up again every 15 minutes.
    if (!(error instanceof DashboardServiceError)) throw error
    // Machine-owned health may name the exact failed claim; it grants no access,
    // changes no dataset and cannot overwrite a reconnect's health.
    await prisma.dashboardDataSource.updateMany({ where: { id: source.id,
      currentAuthorityEpochId: payload.authorityEpochId, refreshAttemptId: payload.attemptId,
      archivedAt: null }, data: failureHealth(source, 'SOURCE_AUTHORITY_UNAVAILABLE') })
    await publishDashboardsUsingSource(deps, source.id, source.organizationId)
    return 'failed'
  }
  const guarded = async <T>(effect: (tx: import('@prisma/client').Prisma.TransactionClient) => Promise<T>) =>
    prisma.$transaction(async (tx) => {
      await consumeDashboardSourceAuthority(tx, authority, payload.attemptId)
      return effect(tx)
    })
  await guarded(async () => undefined)

  const credentialValue = source.credentialRef
    ? await deps.resolveCredential(source.credentialRef)
    : null

  const finishFailure = async (code: string) => {
    await guarded((tx) => tx.dashboardDataSource.update({
      where: { id: source.id },
      data: failureHealth(source, code),
    }))
    await publishDashboardsUsingSource(deps, source.id, source.organizationId)
    return 'failed' as const
  }

  if (source.credentialRef && !credentialValue) return finishFailure('SOURCE_CREDENTIAL_REENTRY_REQUIRED')

  await guarded(async () => undefined)
  let outcome
  try {
    outcome = await fetchDashboardSource(
      {
        origin: source.origin,
        path: source.path,
        queryParams: source.queryParams as Record<string, string> | null,
        etag: source.etag,
        lastModified: source.lastModified,
        ...(credentialValue && source.credentialMode
          ? {
            credential: {
              mode: source.credentialMode as 'bearer' | 'header',
              ...(source.credentialHeader ? { headerName: source.credentialHeader } : {}),
              value: credentialValue,
            },
          }
          : {}),
      },
      deps.egressPolicy,
      deps.fetchDeps,
    )
  } catch (error) {
    // Only a stable code is persisted. An upstream message is
    // attacker-influenced text and never reaches a row a viewer can read.
    return finishFailure(error instanceof DashboardFetchError ? error.code : 'SOURCE_UNREACHABLE')
  }

  if (outcome.status === 'not_modified') {
    // A valid 304 advances freshness without writing another blob.
    await guarded((tx) => tx.dashboardDataSource.update({
      where: { id: source.id },
      data: {
        lastAttemptAt: new Date(),
        lastValidatedAt: new Date(),
        lastErrorCode: null,
        consecutiveFailures: 0,
        claimedAt: null,
        nextRunAt: nextRunAfterSuccess(source.intervalMinutes),
      },
    }))
    await publishDashboardsUsingSource(deps, source.id, source.organizationId)
    return 'not_modified'
  }

  let dataset
  try {
    dataset = await normalizeDashboardDocument({
      document: outcome.document,
      transform: source.transform,
      columns: source.outputColumns as unknown as DashboardOutputColumn[],
      fetchedAt: new Date(),
    })
  } catch (error) {
    return finishFailure(
      error instanceof DashboardNormalizeError ? error.code : 'SOURCE_SCHEMA_MISMATCH',
    )
  }

  const bytes = Buffer.from(JSON.stringify(dataset), 'utf8')

  // Through the FileService chokepoint, so the dataset is quota-gated and
  // carries a StorageUsageEvent like every other blob.
  let stored
  try {
    await guarded(async () => undefined)
    stored = await deps.fileService.store({
      admit: async (tx) => { await consumeDashboardSourceAuthority(tx, authority, payload.attemptId) },
      attribution: attributionFor(source.organizationId, source.authorityUserId),
      organizationId: source.organizationId,
      uploaderId: source.authorityUserId,
      filename: `dashboard-${source.id}-${randomUUID()}.json`,
      mime: 'application/json',
      body: Readable.from(bytes),
    })
  } catch {
    // Quota exhaustion or a storage failure leaves the PREVIOUS dataset
    // current: a dashboard keeps showing its last good numbers rather than
    // going blank because the disk filled up.
    return finishFailure('SOURCE_DATASET_STORE_FAILED')
  }

  try {
    await guarded(async (tx) => {
      const row = await tx.dashboardDataset.create({
        data: {
          organizationId: source.organizationId,
          sourceId: source.id,
          authorityEpochId: payload.authorityEpochId,
          attachmentId: stored.attachment.id,
          schemaVersion: dataset.schemaVersion,
          rowCount: dataset.rows.length,
          byteSize: bytes.byteLength,
          fetchedAt: new Date(dataset.fetchedAt),
        },
      })

      await tx.dashboardDataSource.update({
        where: { id: source.id },
        data: {
          latestDatasetId: row.id,
          lastAttemptAt: new Date(),
          lastValidatedAt: new Date(),
          lastErrorCode: null,
          consecutiveFailures: 0,
          etag: outcome.etag,
          lastModified: outcome.lastModified,
          claimedAt: null,
          nextRunAt: nextRunAfterSuccess(source.intervalMinutes),
        },
      })
    })
  } catch (error) {
    await deps.fileService.delete(stored.attachment.id, source.organizationId,
      attributionFor(source.organizationId, source.authorityUserId)).catch(() => undefined)
    throw error
  }

  await pruneOldDatasets(deps, source.id, source.organizationId).catch(() => undefined)
  await publishDashboardsUsingSource(deps, source.id, source.organizationId)
  return 'refreshed'
}

/**
 * Claims due sources and enqueues one refresh each.
 *
 * The claim is a conditional update on `claimedAt`, so two workers cannot both
 * take the same source, and a source already running is skipped rather than
 * fetched twice.
 */
export const sweepDueDashboardSources = async (
  prisma: PrismaClient,
  input: { limit: number; now?: Date },
): Promise<{ sourceId: string; authorityEpochId: string; attemptId: string }[]> => {
  const now = input.now ?? new Date()
  // A claim older than 15 minutes belonged to a worker that died mid-fetch;
  // the 10 s request deadline means nothing legitimate runs that long.
  const staleClaim = new Date(now.getTime() - 15 * 60_000)

  const due = await prisma.dashboardDataSource.findMany({
    where: {
      archivedAt: null,
      teamId: { not: null },
      kind: 'http',
      currentAuthorityEpochId: { not: null },
      refreshMode: 'interval',
      nextRunAt: { lte: now },
      OR: [{ claimedAt: null }, { claimedAt: { lt: staleClaim } }],
    },
    orderBy: { nextRunAt: 'asc' },
    take: input.limit,
    select: { id: true, claimedAt: true, currentAuthorityEpochId: true },
  })

  const claimed: { sourceId: string; authorityEpochId: string; attemptId: string }[] = []
  for (const source of due) {
    if (!source.currentAuthorityEpochId) continue
    const attemptId = randomUUID()
    const result = await prisma.dashboardDataSource.updateMany({
      where: { id: source.id, currentAuthorityEpochId: source.currentAuthorityEpochId,
        claimedAt: source.claimedAt, archivedAt: null, teamId: { not: null } },
      data: { claimedAt: now, refreshAttemptId: attemptId },
    })
    if (result.count === 1) claimed.push({ sourceId: source.id,
      authorityEpochId: source.currentAuthorityEpochId, attemptId })
  }
  return claimed
}
