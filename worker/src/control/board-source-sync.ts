import type { PrismaClient } from '@prisma/client'
import {
  AdapterNotRegisteredError,
  type BoardSourceAdapter,
  type ConnectionContext,
  type NormalisedComment,
  type NormalisedItem,
  type SyncCheckpoint,
  resolveBoardSourceAdapter,
} from '@nessie/board-sources'
import { BOARD_SOURCE_CLAIM_TIMEOUT_MS, parseLinearBoardConfig } from '@nessie/schemas'
import {
  type ActivitySourceContext,
  applyInboundAssets,
  applyInboundComments,
  createInboundItemApplier,
  autoMatchCommentAuthors,
  autoMatchItemAssignees,
  fetchPendingAssets,
  type IdentityTenant,
  inlineAssetsForComments,
  describeSourceLabels,
  mapsNativeLabels,
  type BoardWatchEvent,
  externalTenantKeyFor,
  isBoardSourceCredentialError,
  loadBoardSourceConnectionContext,
  loadIdentityLinks,
  parseFieldMappings,
  parseStateMapping,
  refreshLinearSourceSchema,
  readLinearSourceAuthority,
} from '@nessie/team-admin'

import { clearHealth } from './board-source-health.js'
import { handleSyncFailure, failSource } from './board-source-sync-failure.js'
import { ensureBoardSourceWebhook } from './board-source-webhooks.js'
import type { BoardSourceSyncDeps } from './board-source-sync-types.js'

import { notifyBoardWatchers } from './board-watch-notify.js'

/**
 * Keeping a project's mirrored items current.
 *
 * The scheduling shape is the dashboard refresher's, because the problem is the
 * same one: `nextRunAt`/`claimedAt` claimed by a conditional UPDATE so two
 * workers cannot run one source at once, capped exponential backoff on
 * transient failure, and a stable `lastErrorCode` rather than an upstream
 * message. What is new is that a *durable* failure names a remedy and alerts —
 * a board that quietly stops updating still looks like a board.
 */

export type { BoardSourceSyncDeps } from './board-source-sync-types.js'
export { buildWebhookCallback, webhookCallbackUrl } from './board-source-webhooks.js'

/**
 * Everything on a page that is not the item's mapped fields: the people who
 * commented, the comments themselves (an item's own and the comment lane's),
 * and the files and links. Applied after the items, so every comment's task
 * exists, and comments before files, so a file hanging off a comment finds it.
 * Runs whatever the item outcome was — an `unchanged` item still has comments.
 */
export const applyPageActivity = async (
  deps: Pick<BoardSourceSyncDeps, 'prisma'>,
  source: ActivitySourceContext,
  tenant: IdentityTenant,
  teamId: string | null,
  adapter: Pick<BoardSourceAdapter, 'assetHosts' | 'isAssetUrl'>,
  page: { items: readonly NormalisedItem[]; comments?: readonly NormalisedComment[] },
): Promise<Set<string>> => {
  const laneComments = page.comments ?? []
  const comments = [...page.items.flatMap((item) => item.comments ?? []), ...laneComments]
  await autoMatchCommentAuthors(deps.prisma, tenant, teamId, comments,
    source.identityByExternalUserId)
  const touched = await applyInboundComments(deps.prisma, source, comments)
  const assets = [
    ...page.items.flatMap((item) => item.attachments ?? []),
    ...inlineAssetsForComments(laneComments, adapter),
  ]
  for (const taskId of await applyInboundAssets(deps.prisma, source, assets)) touched.add(taskId)
  return touched
}

/**
 * Store what is pending, then tell each touched ticket once. The fetch is
 * bounded per job; a failure inside it is the file's, recorded on its row.
 */
export const finishActivity = async (
  deps: BoardSourceSyncDeps,
  source: ActivitySourceContext,
  adapter: Pick<BoardSourceAdapter, 'fetchAsset'>,
  context: ConnectionContext,
  touched: Set<string>,
): Promise<void> => {
  if (deps.fileService) {
    const stored = await fetchPendingAssets(deps.prisma, {
      source,
      adapter,
      context,
      fileService: deps.fileService,
    })
    for (const taskId of stored) touched.add(taskId)
  }
  if (!deps.publishTaskActivity) return
  for (const taskId of touched) {
    const task = await deps.prisma.task.findFirst({ where: { id: taskId, organizationId: source.organizationId,
      externalLink: { sourceId: source.id } }, select: { projectId: true } })
    if (!task?.projectId) continue
    await deps.publishTaskActivity({
      organizationId: source.organizationId,
      projectId: task.projectId,
      taskId,
    })
  }
}

/**
 * Re-read the container's labels and bring every label the source owns — one
 * row per board that has needed it — up to the provider's name and colour, so
 * a recolour upstream reaches every board's pill without any issue changing.
 * The default board also gets any label it lacks, so the picker offers the
 * container's labels there. Returns whether any label was described.
 */
export const refreshSourceLabels = async (
  deps: Pick<BoardSourceSyncDeps, 'prisma'>,
  adapter: Pick<BoardSourceAdapter, 'describeContainer'>,
  context: ConnectionContext,
  source: { id: string; organizationId: string; projectId: string; fieldMappings: unknown },
  container: Record<string, unknown>,
): Promise<boolean> => {
  if (!mapsNativeLabels(parseFieldMappings(source.fieldMappings))) return false
  const description = await adapter.describeContainer(context, container)
  if (!description.labels || description.labels.length === 0) return false
  return describeSourceLabels(deps.prisma, source, description.labels)
}

const parseCheckpoint = (value: unknown): SyncCheckpoint => {
  if (value && typeof value === 'object' && 'phase' in value) {
    return value as SyncCheckpoint
  }
  return { phase: 'initial' }
}

/** Pages per job, so one enormous first import cannot hold a worker forever. */
const MAX_PAGES_PER_JOB = 100

export const executeBoardSourceSync = async (
  deps: BoardSourceSyncDeps,
  input: { sourceId: string },
): Promise<{ applied: number; outcome: 'completed' | 'paused' | 'failed' }> => {
  const { prisma } = deps
  const source = await prisma.boardSource.findUnique({
    where: { id: input.sourceId },
    include: {
      connection: { select: { id: true, externalTenantId: true } },
      project: { select: { teamId: true } },
    },
  })
  if (!source) return { applied: 0, outcome: 'failed' }
  if (source.healthState === 'paused') {
    await prisma.boardSource.update({
      where: { id: source.id },
      data: { claimedAt: null },
    })
    return { applied: 0, outcome: 'paused' }
  }

  if (parseLinearBoardConfig(source.linearBoardConfig)) {
    try { await readLinearSourceAuthority(prisma, source.id) }
    catch (cause) {
      await handleSyncFailure(deps, source, cause)
      return { applied: 0, outcome: 'failed' }
    }
  }
  const context = await loadBoardSourceConnectionContext(
    prisma,
    source.connectionId,
    deps.encryptionSecret,
  )
  if (isBoardSourceCredentialError(context)) {
    // Each of these is a state a person can act on, and the remedy differs, so
    // they are not collapsed into one "error".
    const transition =
      context.error === 'OWNER_INACTIVE'
        ? { state: 'owner_inactive' as const, reason: 'OWNER_INACTIVE' }
        : { state: 'needs_reauthorization' as const, reason: 'CREDENTIAL_REJECTED' }
    await failSource(deps, source.id, transition, { resetClaim: true })
    return { applied: 0, outcome: 'failed' }
  }

  let adapter
  try {
    adapter = resolveBoardSourceAdapter(source.provider)
  } catch (cause) {
    if (cause instanceof AdapterNotRegisteredError) {
      await failSource(
        deps,
        source.id,
        {
          state: 'misconfigured',
          reason: 'PROVIDER_NOT_CONFIGURED',
          detail: source.provider,
        },
        { resetClaim: true },
      )
      return { applied: 0, outcome: 'failed' }
    }
    throw cause
  }

  const container = source.container as Record<string, unknown>
  const tenant = {
    organizationId: source.organizationId,
    provider: source.provider,
    externalTenantKey: externalTenantKeyFor(source),
  }
  const applyContext = {
    id: source.id,
    organizationId: source.organizationId,
    projectId: source.projectId,
    provider: source.provider,
    stateMapping: parseStateMapping(source.stateMapping),
    fieldMappings: parseFieldMappings(source.fieldMappings),
    identityByExternalUserId: await loadIdentityLinks(prisma, tenant, source.project.teamId),
  }

  await prisma.boardSource.update({
    where: { id: source.id },
    data: { lastSyncStartedAt: new Date() },
  })

  let checkpoint = parseCheckpoint(source.checkpoint)
  // An initial sync is a `created` for every row — 543 of them on the first
  // real board this ran against. Nobody asked to be told that a board they
  // just connected has tickets on it, so a first sync tells nobody and the
  // watchers start from the next change.
  const initialSync = checkpoint.phase === 'initial'
  const events: BoardWatchEvent[] = []
  let applied = 0
  let unmappedState: string | null = null
  const touched = new Set<string>()
  let labelsRefreshed = false

  try {
    if (parseLinearBoardConfig(source.linearBoardConfig)) {
      // The provider owns exact workflow IDs/names/order even when no issue changed on this poll.
      await refreshLinearSourceSchema(prisma, source.id, await adapter.describeContainer(context, container))
    }
    // Every initial sync re-describes, so labels nobody has used on an issue
    // yet — and their colours — are there to choose from on the first day.
    if (initialSync) {
      labelsRefreshed = await refreshSourceLabels(deps, adapter, context, source, container)
    }
    for (let page = 0; page < MAX_PAGES_PER_JOB; page += 1) {
      const result = await adapter.fetchPage(context, container, checkpoint, {
        syncWindowDays: source.syncWindowDays,
      })
      // Before the page is applied, not after: an assignee this run can
      // recognise by email must land on the very items that named them, rather
      // than on whatever changes next.
      await autoMatchItemAssignees(
        prisma,
        tenant,
        source.project.teamId,
        result.items,
        applyContext.identityByExternalUserId,
      )
      const applyItem = createInboundItemApplier(prisma, applyContext)
      for (const item of result.items) {
        const outcome = await applyItem(item)
        if (outcome.applied === 'unmapped_state') {
          unmappedState = outcome.stateName
          continue
        }
        if (outcome.applied === 'created' || outcome.applied === 'updated') {
          applied += 1
          if (!initialSync && outcome.changes.length > 0) {
            events.push({
              taskId: outcome.taskId,
              projectId: source.projectId,
              organizationId: source.organizationId,
              fingerprint: outcome.fingerprint,
              changes: outcome.changes,
            })
          }
        }
      }
      const pageTouched = await applyPageActivity(
        deps, applyContext, tenant, source.project.teamId, adapter, result,
      )
      for (const taskId of pageTouched) touched.add(taskId)
      checkpoint = result.checkpoint
      // Persisted after every page, so a killed worker resumes rather than
      // restarting an import that may be thousands of items long.
      await prisma.boardSource.update({
        where: { id: source.id },
        data: { checkpoint: checkpoint as unknown as object },
      })
      if (!result.hasMore) break
    }

    await finishActivity(deps, applyContext, adapter, context, touched)

    if (deps.publicApiUrl) await ensureBoardSourceWebhook(deps, adapter, context, source, container)

    if (unmappedState) {
      await failSource(
        deps,
        source.id,
        { state: 'misconfigured', reason: 'UNMAPPED_STATE', detail: unmappedState },
        { resetClaim: true, keepSchedule: true },
      )
    } else {
      await prisma.boardSource.update({
        where: { id: source.id },
        data: {
          lastSyncCompletedAt: new Date(),
          consecutiveFailures: 0,
          lastErrorCode: null,
          claimedAt: null,
          nextRunAt: new Date(Date.now() + pollingIntervalMs(adapter)),
        },
      })
      await clearHealth(prisma, source.id)
    }

    // Cards carry label pills and comment and file counts, so any of those
    // changing repaints the board, not only a changed item.
    if (applied > 0 || touched.size > 0 || labelsRefreshed) {
      await deps.publishBoardUpdated({
        organizationId: source.organizationId,
        projectId: source.projectId,
      })
    }
    // A sweep is reconciliation and may carry a backlog after an outage, so its
    // watchers hear one summary rather than one message per ticket. A webhook —
    // "this changed just now" — is the per-ticket case, and lives elsewhere.
    await notifyBoardWatchers(prisma, events, { delivery: 'sweep' })
    return { applied, outcome: 'completed' }
  } catch (cause) {
    await handleSyncFailure(deps, source, cause)
    return { applied, outcome: 'failed' }
  }
}

const pollingIntervalMs = (adapter: { incrementalPollingIntervalMs?: number }): number =>
  adapter.incrementalPollingIntervalMs ?? 15 * 60 * 1000

export const sweepDueBoardSources = async (
  prisma: PrismaClient,
  input: { limit: number; now?: Date },
): Promise<{ sourceId: string; claimedAt: Date }[]> => {
  const now = input.now ?? new Date()
  const staleClaim = new Date(now.getTime() - BOARD_SOURCE_CLAIM_TIMEOUT_MS)

  const due = await prisma.boardSource.findMany({
    where: {
      healthState: { notIn: ['paused', 'owner_inactive'] },
      nextRunAt: { lte: now },
      OR: [{ claimedAt: null }, { claimedAt: { lt: staleClaim } }],
    },
    orderBy: { nextRunAt: 'asc' },
    take: input.limit,
    select: { id: true, claimedAt: true },
  })

  const claimed: { sourceId: string; claimedAt: Date }[] = []
  for (const source of due) {
    const result = await prisma.boardSource.updateMany({
      where: { id: source.id, claimedAt: source.claimedAt },
      data: { claimedAt: now },
    })
    if (result.count === 1) claimed.push({ sourceId: source.id, claimedAt: now })
  }
  return claimed
}
