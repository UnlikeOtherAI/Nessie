import { BoardSourceAuthorityError, LinearSourceContentionError } from '@nessie/team-admin'
import { SourceAuthError, SourceContainerGoneError, SourceCursorExpiredError, SourceRateLimitedError }
  from '@nessie/board-sources'
import { BOARD_SOURCE_BACKOFF_CEILING_MS } from '@nessie/schemas'
import type { BoardSourceSyncDeps } from './board-source-sync.js'
import { claimHealthTransition } from './board-source-health.js'
import { mutateCurrentBoardSourceEpoch } from './board-source-attempt-state.js'

const backoffMs = (consecutiveFailures: number): number =>
  Math.min(60_000 * 2 ** Math.min(consecutiveFailures, 9), BOARD_SOURCE_BACKOFF_CEILING_MS)

export const handleSyncFailure = async (
  deps: BoardSourceSyncDeps,
  source: { id: string; consecutiveFailures: number; authorityEpochId?: string },
  cause: unknown,
): Promise<void> => {
  const { prisma } = deps

  if (cause instanceof BoardSourceAuthorityError) {
    if (cause.reason === 'denied') {
      await failSource(deps, source.id, { state: 'needs_reauthorization', reason: 'CREDENTIAL_REJECTED' },
        { resetClaim: true }, source.authorityEpochId)
    } else await mutateCurrentBoardSourceEpoch(prisma, source.id, source.authorityEpochId,
      tx => tx.boardSource.update({ where: { id: source.id }, data: {
      claimedAt: null, nextRunAt: new Date(Date.now() + 30_000), lastErrorCode: 'UOA_AUTHORIZATION_UNAVAILABLE',
    } }))
    return
  }
  // Contention does not diagnose a broken provider. Keep its health/failure budget and cursor intact.
  if (cause instanceof LinearSourceContentionError) {
    await mutateCurrentBoardSourceEpoch(prisma, source.id, source.authorityEpochId,
      tx => tx.boardSource.update({ where: { id: source.id }, data: {
      claimedAt: null, nextRunAt: new Date(Date.now() + 5_000),
    } }))
    return
  }

  // A transient budget refusal is not a health state: the board's freshness
  // simply ages while the backoff runs.
  if (cause instanceof SourceRateLimitedError) {
    const failures = source.consecutiveFailures + 1
    await mutateCurrentBoardSourceEpoch(prisma, source.id, source.authorityEpochId,
      tx => tx.boardSource.update({
      where: { id: source.id },
      data: {
        consecutiveFailures: failures,
        lastErrorCode: 'SOURCE_RATE_LIMITED',
        claimedAt: null,
        nextRunAt: new Date(Date.now() + (cause.retryAfterMs ?? backoffMs(failures))),
      },
    }))
    return
  }

  // A stale cursor is recoverable by construction: drop it and re-read the
  // window on the next run.
  if (cause instanceof SourceCursorExpiredError) {
    await mutateCurrentBoardSourceEpoch(prisma, source.id, source.authorityEpochId,
      tx => tx.boardSource.update({
      where: { id: source.id },
      data: {
        checkpoint: { phase: 'initial' },
        claimedAt: null,
        nextRunAt: new Date(),
      },
    }))
    return
  }

  if (cause instanceof SourceAuthError) {
    await failSource(
      deps,
      source.id,
      { state: 'needs_reauthorization', reason: 'CREDENTIAL_REJECTED' },
      { resetClaim: true }, source.authorityEpochId,
    )
    return
  }

  if (cause instanceof SourceContainerGoneError) {
    await failSource(
      deps,
      source.id,
      { state: 'misconfigured', reason: 'CONTAINER_GONE' },
      { resetClaim: true }, source.authorityEpochId,
    )
    return
  }

  const failures = source.consecutiveFailures + 1
  const authorizationCode = cause instanceof Error && [
    'LINEAR_OWNER_ACCESS_REVOKED', 'UOA_AUTHORIZATION_UNAVAILABLE',
  ].includes(cause.message) ? cause.message : null
  const exhausted = backoffMs(failures) >= BOARD_SOURCE_BACKOFF_CEILING_MS
  await mutateCurrentBoardSourceEpoch(prisma, source.id, source.authorityEpochId,
      tx => tx.boardSource.update({
    where: { id: source.id },
    data: {
      consecutiveFailures: failures,
      lastErrorCode: authorizationCode ?? 'SOURCE_HTTP_ERROR',
      claimedAt: null,
      nextRunAt: new Date(Date.now() + backoffMs(failures)),
    },
  }))
  // Only once the backoff is spent does a failing source become a thing a
  // person is told about; before that it is a hiccup that fixed itself.
  if (exhausted || authorizationCode === 'LINEAR_OWNER_ACCESS_REVOKED') {
    await failSource(
      deps,
      source.id,
      { state: 'error', reason: authorizationCode ?? 'SYNC_FAILED',
        errorCode: authorizationCode ?? 'SOURCE_HTTP_ERROR' },
      { resetClaim: false, keepSchedule: true }, source.authorityEpochId,
    )
  }
}

export const failSource = async (
  deps: BoardSourceSyncDeps,
  sourceId: string,
  transition: Parameters<typeof claimHealthTransition>[2],
  options: { resetClaim: boolean; keepSchedule?: boolean },
  epochId?: string,
): Promise<void> => {
  const revision = await mutateCurrentBoardSourceEpoch(deps.prisma, sourceId, epochId, async tx => {
  if (options.resetClaim && !options.keepSchedule) {
    await tx.boardSource.update({
      where: { id: sourceId },
      data: { claimedAt: null, nextRunAt: null },
    })
  } else if (options.resetClaim) {
    await tx.boardSource.update({
      where: { id: sourceId },
      data: { claimedAt: null },
    })
  }
  return claimHealthTransition(tx, sourceId, transition)
  })
  if (revision !== null) await deps.enqueueHealthAlert({ sourceId, revision })
}
