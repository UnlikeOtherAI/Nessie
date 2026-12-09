import { Prisma } from '@prisma/client'

// The run liveness state table (docs/plans/2026-10-12-run-liveness-and-ownership.md,
// I1 and D0) as SQL, in one place. The executor claim, the terminal primitive's
// recovery guards, and — once recovery is enabled — the reconciliation handler
// and its backstop sweep all read a run's liveness through these fragments, so
// "is anyone going to finish this run" has exactly one answer.
//
// Every interval is applied with the database's clock, never a worker's: with N
// workers the comparison is between machines whose clocks drift.
//
// Each fragment takes the SQL alias of the `runs` (or `queue_jobs`) row it
// speaks about and is evaluated against the statement's snapshot. A guard that
// must see writes committed while it waited for the run's row lock therefore
// takes that lock in an earlier statement of its transaction
// (`transitionRunTerminal` does), and a writer that makes a run recoverable —
// a fresh `run.execute` enqueue for an existing run — orders itself against a
// recovery by holding the run row (`FOR NO KEY UPDATE` or `FOR KEY SHARE`)
// while it commits.

/**
 * How long an executor may go silent before another may take its run over.
 * The heartbeat is every 30 s, so this is four missed beats.
 */
export const EXECUTOR_TAKEOVER_MS = 2 * 60 * 1000
const EXECUTOR_TAKEOVER_INTERVAL = '2 minutes'

/**
 * The Stop bound (I7): how long after Stop a run with a live executor may keep
 * running before the cancel-deadline path ends it regardless of its heartbeat.
 * It is the per-run drain grace a stopping loop gives its in-flight inference
 * or tool batch to land (`DEFAULT_DRAIN_GRACE_MS` in `worker/src/run/loop-resume.ts`,
 * 5 s) plus 30 s for the heartbeat that carries the cancel to reach the loop.
 * `runs.cancel_deadline_at` is `cancel_requested_at` plus this, on the database
 * clock; migration `20261012170600_run_cancel_deadline_backfill` wrote the same
 * literal for the cancels requested before the column existed.
 */
export const RUN_STOP_DEADLINE_MS = 35_000
export const RUN_STOP_DEADLINE_INTERVAL = '35 seconds'

/** Statuses that hold a run's `(agent, thread)` slot and must each have a recovery path. */
export const ACTIVE_RUN_STATUSES = ['pending', 'running', 'waiting_approval', 'waiting_input'] as const

/**
 * The registered waits (D3): every suspension records which continuation it
 * waits on (`runs.wait_kind`), its reference (`runs.wait_ref`) and its deadline
 * (`runs.wait_expires_at`). `runs_wait_kind_check` holds the same list; adding
 * a kind changes both. A waiting run with no recorded kind predates the
 * registry and is reported, never repaired.
 *
 * - `approval`: a tool approval (`approval_requests.id`).
 * - `card`: an agent card posted with `wait: true` (`agent_cards.id`).
 * - `kelpie`: a Kelpie job the run waits on (`kelpie_jobs.id`).
 * - `outcome_access`: an Outcome Job access block (`outcome_job_access_blocks.id`).
 * - `pending_input`: a person's reply in the conversation.
 * - `app_connection`: an app connection the run asked for (`agent_app_connection_requests.id`).
 * - `generic_worker`: a generic task worker the run waits on.
 */
export const RUN_WAIT_KINDS = [
  'approval',
  'card',
  'kelpie',
  'outcome_access',
  'pending_input',
  'app_connection',
  'generic_worker',
] as const
export type RunWaitKind = (typeof RUN_WAIT_KINDS)[number]

/**
 * Task-set attempt statuses after which the attempt no longer drives its run
 * (`worker/src/task-sets/execute.ts`). Any other status is a live non-queue
 * starter (I1's "registered non-queue starter").
 */
const TASK_SET_ATTEMPT_FINISHED_STATUSES = ['completed', 'failed', 'interrupted'] as const

/** The idempotency-key prefix of an earlier capped run's credit-budget preparation job. */
export const RUN_CREDIT_BUDGET_PREPARATION_KEY_PREFIX = 'run-credit-budget:'

const SQL_ALIAS = /^[a-z_][a-z0-9_]*$/

const alias = (name: string): Prisma.Sql => {
  if (!SQL_ALIAS.test(name)) throw new Error(`Not a SQL alias: ${name}`)
  return Prisma.raw(name)
}

// Inlined rather than bound: these are this module's own constants, and a
// bound text parameter does not compare with the `RunStatus` enum column.
const list = (values: readonly string[]): Prisma.Sql => {
  if (!values.every((value) => SQL_ALIAS.test(value))) throw new Error('Not a status literal list')
  return Prisma.raw(values.map((value) => `'${value}'`).join(', '))
}

/** The run's executor has heartbeated within the takeover window. */
export const executorLiveSql = (run: string): Prisma.Sql => {
  const r = alias(run)
  return Prisma.sql`(${r}.executor_heartbeat_at IS NOT NULL
    AND ${r}.executor_heartbeat_at >= now() - ${EXECUTOR_TAKEOVER_INTERVAL}::interval)`
}

/**
 * A claim may take the run: it is `pending`, or `running` with no live
 * executor (a crash, or an orderly hand-back that cleared the heartbeat).
 * Exactly the runs no live executor holds, so it doubles as the
 * `no_live_executor` recovery guard.
 */
export const runClaimableSql = (run: string): Prisma.Sql => {
  const r = alias(run)
  return Prisma.sql`(${r}.status = 'pending'
    OR (${r}.status = 'running' AND NOT ${executorLiveSql(run)}))`
}

/** Somebody asked the run to stop. */
export const runCancelRequestedSql = (run: string): Prisma.Sql =>
  Prisma.sql`${alias(run)}.cancel_requested_at IS NOT NULL`

/** The run's Stop deadline has passed: it ends now, whatever its heartbeat says (I7). */
export const runCancelDeadlinePassedSql = (run: string): Prisma.Sql => {
  const r = alias(run)
  return Prisma.sql`(${r}.status IN (${list(ACTIVE_RUN_STATUSES)})
    AND ${r}.cancel_deadline_at IS NOT NULL AND ${r}.cancel_deadline_at <= now())`
}

/**
 * A queue job that will still be claimed: `pending`, or `processing` under a
 * valid lock or reclaimable within its failure budget. Not `dead`/`done`, and
 * not a `processing` row whose lock expired at its last attempt — the
 * dead-letter sweep takes that one. Admission no longer holds a run for its
 * credit cap; a `budget_held` row admitted before that is live only while its
 * credit-budget preparation is, which now only releases it.
 */
export const queueJobLiveSql = (job: string): Prisma.Sql => {
  const j = alias(job)
  const claimable = (row: Prisma.Sql) => Prisma.sql`(${row}.status = 'pending'
    OR (${row}.status = 'processing' AND ${row}.locked_until IS NOT NULL
      AND (${row}.locked_until >= now() OR ${row}.attempt < ${row}.max_attempts)))`
  return Prisma.sql`(${claimable(j)}
    OR (${j}.status = 'budget_held' AND ${j}.run_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM queue_jobs AS preparation
      WHERE preparation.idempotency_key = ${RUN_CREDIT_BUDGET_PREPARATION_KEY_PREFIX} || ${j}.run_id::text
        AND ${claimable(Prisma.raw('preparation'))})))`
}

/**
 * The run has a live `run.execute` job, read through the typed link
 * `queue_jobs.run_id` and its partial index. Recovery is enabled only once the
 * link's trigger has existed for a deploy and history is backfilled, so this
 * deliberately has no `payload->>'runId'` fallback.
 */
export const linkedRunJobLiveSql = (run: string): Prisma.Sql =>
  Prisma.sql`EXISTS (
    SELECT 1 FROM queue_jobs AS run_job
    WHERE run_job.run_id = ${alias(run)}.id AND run_job.topic = 'run.execute'
      AND ${queueJobLiveSql('run_job')})`

/** A task-set attempt still drives the run: the one registered non-queue starter. */
export const taskSetStarterLiveSql = (run: string): Prisma.Sql =>
  Prisma.sql`EXISTS (
    SELECT 1 FROM task_set_attempts AS starter
    WHERE starter.run_id = ${alias(run)}.id
      AND starter.status NOT IN (${list(TASK_SET_ATTEMPT_FINISHED_STATUSES)}))`

/** The suspension recorded a registered continuation that has not expired. */
export const runWaitOpenSql = (run: string): Prisma.Sql => {
  const r = alias(run)
  return Prisma.sql`(${r}.wait_kind IS NOT NULL
    AND (${r}.wait_expires_at IS NULL OR ${r}.wait_expires_at > now()))`
}

/**
 * I1: the run's state has its recovery path. A terminal run needs none.
 *
 * | Status | Path |
 * | --- | --- |
 * | `pending` | a live linked `run.execute` job, or a live task-set attempt |
 * | `running` | a live executor, a live linked job (which takes a silent executor over), or a live task-set attempt |
 * | `waiting_*` | the recorded, unexpired continuation |
 *
 * A healthy running run has both an executor and a job; either alone still
 * has somebody who will move it, which is all this asks.
 */
export const runHasRecoveryPathSql = (run: string): Prisma.Sql => {
  const r = alias(run)
  return Prisma.sql`(CASE ${r}.status
    WHEN 'pending' THEN (${linkedRunJobLiveSql(run)} OR ${taskSetStarterLiveSql(run)})
    WHEN 'running' THEN (${executorLiveSql(run)} OR ${linkedRunJobLiveSql(run)}
      OR ${taskSetStarterLiveSql(run)})
    WHEN 'waiting_approval' THEN ${runWaitOpenSql(run)}
    WHEN 'waiting_input' THEN ${runWaitOpenSql(run)}
    ELSE true
  END)`
}

/**
 * The run's kind is registered, so recovery may repair it. A waiting run with
 * no recorded wait kind suspended before the registry existed: it is reported,
 * never repaired.
 */
export const runRecoveryRegisteredSql = (run: string): Prisma.Sql => {
  const r = alias(run)
  return Prisma.sql`(${r}.status IN ('pending', 'running') OR ${r}.wait_kind IS NOT NULL)`
}

/** An active, registered run with no recovery path: recovery ends it. */
export const runOrphanedSql = (run: string): Prisma.Sql => {
  const r = alias(run)
  return Prisma.sql`(${r}.status IN (${list(ACTIVE_RUN_STATUSES)})
    AND ${runRecoveryRegisteredSql(run)} AND NOT ${runHasRecoveryPathSql(run)})`
}

/**
 * The named predicates a recovery path may end a run under
 * (`transitionRunTerminal`'s `recovery` guard):
 *
 * - `no_live_executor`: nobody executes the run (`runClaimableSql`). Stop of a
 *   run without a live executor, a claim that found Stop requested, and every
 *   terminal write before a claim.
 * - `cancel_deadline_passed`: the Stop deadline passed (`runCancelDeadlinePassedSql`),
 *   regardless of the heartbeat.
 * - `orphaned`: the state table finds no recovery path (`runOrphanedSql`).
 */
export const RUN_RECOVERY_PREDICATES = ['no_live_executor', 'cancel_deadline_passed', 'orphaned'] as const
export type RunRecoveryPredicate = (typeof RUN_RECOVERY_PREDICATES)[number]

export const runRecoveryPredicateSql = (predicate: RunRecoveryPredicate, run: string): Prisma.Sql => {
  switch (predicate) {
    case 'no_live_executor': return runClaimableSql(run)
    case 'cancel_deadline_passed': return runCancelDeadlinePassedSql(run)
    case 'orphaned': return runOrphanedSql(run)
  }
}
