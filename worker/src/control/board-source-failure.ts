import { SourceAuthError, SourceContainerGoneError, SourceCursorExpiredError, SourceRateLimitedError } from '@nessie/board-sources'
import { BOARD_SOURCE_BACKOFF_CEILING_MS } from '@nessie/schemas'
import { claimHealthTransition } from './board-source-health.js'
import type { BoardSourceSyncDeps } from './board-source-sync.js'

const backoffMs = (consecutiveFailures: number): number =>
  Math.min(60_000 * 2 ** Math.min(consecutiveFailures, 9), BOARD_SOURCE_BACKOFF_CEILING_MS)

export const handleSyncFailure = async (
  deps: BoardSourceSyncDeps,
  source: { id: string; consecutiveFailures: number },
  cause: unknown,
  adapter: { incrementalPollingIntervalMs?: number },
): Promise<void> => {
  const { prisma } = deps

  // A transient budget refusal is not a health state: the board's freshness
  // simply ages while the backoff runs.
  if (cause instanceof SourceRateLimitedError) {
    const failures = source.consecutiveFailures + 1
    await prisma.boardSource.update({
      where: { id: source.id },
      data: {
        consecutiveFailures: failures,
        lastErrorCode: 'SOURCE_RATE_LIMITED',
        claimedAt: null,
        nextRunAt: new Date(Date.now() + (cause.retryAfterMs ?? backoffMs(failures))),
      },
    })
    return
  }

  // A stale cursor is recoverable by construction: drop it and re-read the
  // window on the next run.
  if (cause instanceof SourceCursorExpiredError) {
    await prisma.boardSource.update({
      where: { id: source.id },
      data: {
        checkpoint: { phase: 'initial' },
        claimedAt: null,
        nextRunAt: new Date(),
      },
    })
    return
  }

  if (cause instanceof SourceAuthError) {
    await failSource(
      deps,
      source.id,
      { state: 'needs_reauthorization', reason: 'CREDENTIAL_REJECTED' },
      { resetClaim: true },
    )
    return
  }

  if (cause instanceof SourceContainerGoneError) {
    await failSource(
      deps,
      source.id,
      { state: 'misconfigured', reason: 'CONTAINER_GONE' },
      { resetClaim: true },
    )
    return
  }

  const failures = source.consecutiveFailures + 1
  const exhausted = backoffMs(failures) >= BOARD_SOURCE_BACKOFF_CEILING_MS
  await prisma.boardSource.update({
    where: { id: source.id },
    data: {
      consecutiveFailures: failures,
      lastErrorCode: 'SOURCE_HTTP_ERROR',
      claimedAt: null,
      nextRunAt: new Date(Date.now() + backoffMs(failures)),
    },
  })
  // Only once the backoff is spent does a failing source become a thing a
  // person is told about; before that it is a hiccup that fixed itself.
  if (exhausted) {
    await failSource(
      deps,
      source.id,
      { state: 'error', reason: 'SYNC_FAILED', errorCode: 'SOURCE_HTTP_ERROR' },
      { resetClaim: false, keepSchedule: true },
    )
  }
  void adapter
}

export const failSource = async (
  deps: BoardSourceSyncDeps,
  sourceId: string,
  transition: Parameters<typeof claimHealthTransition>[2],
  options: { resetClaim: boolean; keepSchedule?: boolean },
): Promise<void> => {
  if (options.resetClaim && !options.keepSchedule) {
    await deps.prisma.boardSource.update({
      where: { id: sourceId },
      data: { claimedAt: null, nextRunAt: null },
    })
  } else if (options.resetClaim) {
    await deps.prisma.boardSource.update({
      where: { id: sourceId },
      data: { claimedAt: null },
    })
  }
  const revision = await claimHealthTransition(deps.prisma, sourceId, transition)
  if (revision !== null) await deps.enqueueHealthAlert({ sourceId, revision })
}

