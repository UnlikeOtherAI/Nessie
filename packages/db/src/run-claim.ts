import { Prisma, type PrismaClient } from '@prisma/client'
import type { RunStatus, PersonalInferenceRunSnapshot } from '@nessie/schemas'

import { runCancelRequestedSql, runClaimableSql } from './run-recovery.js'

// The executor claim as a compare-and-set (docs/plans/2026-10-12-run-liveness-and-ownership.md,
// D0, R8). The worker's `claimRunForExecution` mints the token and registers
// the fence; this is the statement.

export type RunExecutionClaimOptions = {
  /** Every route proves the funding source under the same locked-row claim. Absence admits no personal pin. */
  personalInferenceSnapshot?: PersonalInferenceRunSnapshot | null
  /**
   * What the claim does with a run whose Stop was requested:
   *
   * - `refuse` (the default): leave it unclaimed and report `cancel_requested`,
   *   so the caller ends it instead of executing it.
   * - `admit`: claim it anyway and report `cancelRequested: true`, for a
   *   caller that honours the Stop itself under the claim — a task set reads it
   *   as its pause and settles the attempt it was processing.
   */
  cancelRequested?: 'refuse' | 'admit'
  /**
   * Who the run takes steers from mid-run, stored by the same statement so a
   * reader that sees the run `running` sees this answer with it. Unset stores
   * null: the run takes nothing mid-run.
   */
  steeringRequesterUserId?: string | null
}

/**
 * - `claimed: true`: the run is now `running` under `token`. `priorStatus`
 *   `running` means a takeover from a silent executor.
 * - `reason: 'cancel_requested'`: the run was claimable but its Stop was
 *   requested; nothing was written. Only with `cancelRequested: 'refuse'`.
 * - `reason: 'not_claimable'`: the run is terminal, suspended, or held by a
 *   live executor (`priorStatus` says which), or does not exist (`null`).
 */
export type RunExecutionClaim =
  | { claimed: true; cancelRequested: boolean; priorStatus: RunStatus; retrySetup?: true }
  | { claimed: false; reason: 'cancel_requested'; priorStatus: RunStatus }
  | { claimed: false; reason: 'not_claimable'; priorStatus: RunStatus | null }

type ClaimRow = {
  cancel_requested: boolean
  claimable: boolean
  claimed: boolean
  prior_status: RunStatus
  retry_setup: boolean | null
  source_matches: boolean
}

/**
 * Flip a claimable run to `running` under `token` in one statement.
 *
 * A true compare-and-set: the CTE locks the run row (`FOR UPDATE`) and the
 * UPDATE's conditions are on `runs.*`. After waiting on that lock Postgres
 * re-evaluates them against the row a concurrent writer committed, so a run
 * cancelled, suspended or claimed meanwhile is not claimed again. (The
 * statement this replaced decided on a snapshot of the row taken before the
 * wait, so it re-claimed exactly those runs.) `prior_status` is the status of
 * the locked row, which is the status the claim replaced.
 */
export const claimRunExecution = async (
  prisma: Pick<PrismaClient, '$queryRaw'>,
  runId: string,
  token: string,
  options: RunExecutionClaimOptions = {},
): Promise<RunExecutionClaim> => {
  const admitCancelRequested = options.cancelRequested === 'admit'
  const sourceMatches = options.personalInferenceSnapshot
    ? Prisma.sql`runs.personal_inference_snapshot = ${JSON.stringify(options.personalInferenceSnapshot)}::jsonb`
    : Prisma.sql`runs.personal_inference_snapshot IS NULL`
  const rows = await prisma.$queryRaw<ClaimRow[]>(Prisma.sql`
    WITH prior AS (
      SELECT runs.id, runs.status,
        (runs.status = 'running' AND runs.setup_retry_at = runs.started_at
          AND runs.context_view_revision = 0 AND runs.context_view IS NULL) AS retry_setup,
        ${runClaimableSql('runs')} AS claimable,
        ${runCancelRequestedSql('runs')} AS cancel_requested,
        ${sourceMatches} AS source_matches
      FROM runs
      WHERE runs.id = ${runId}::uuid
      FOR UPDATE
    ), claimed AS (
      UPDATE runs
      SET status = 'running',
          -- Keep the attempt boundary for card previews. An older worker may have
          -- already taken this run before the first-claim column was deployed.
          first_claimed_at = COALESCE(runs.first_claimed_at,
            CASE WHEN runs.status = 'running' THEN runs.started_at END,
            clock_timestamp() AT TIME ZONE 'UTC'),
          started_at = now(), setup_retry_at = NULL,
          executor_token = ${token}::uuid,
          executor_heartbeat_at = now(),
          steering_requester_user_id = ${options.steeringRequesterUserId ?? null}::uuid
      FROM prior
      WHERE runs.id = prior.id
        AND ${runClaimableSql('runs')}
        AND ${sourceMatches}
        AND (${admitCancelRequested} OR NOT ${runCancelRequestedSql('runs')})
      RETURNING runs.id
    )
    SELECT prior.status AS prior_status, prior.retry_setup, prior.claimable,
      prior.cancel_requested, prior.source_matches,
      EXISTS (SELECT 1 FROM claimed) AS claimed
    FROM prior
  `)
  const row = rows[0]
  if (!row) return { claimed: false, priorStatus: null, reason: 'not_claimable' }
  if (row.claimed) return { cancelRequested: row.cancel_requested, claimed: true, priorStatus: row.prior_status,
    ...(row.retry_setup ? { retrySetup: true } : {}) }
  if (row.source_matches && row.claimable && row.cancel_requested) {
    return { claimed: false, priorStatus: row.prior_status, reason: 'cancel_requested' }
  }
  return { claimed: false, priorStatus: row.prior_status, reason: 'not_claimable' }
}
