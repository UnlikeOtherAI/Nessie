import { Prisma } from '@prisma/client'
import {
  RUN_TERMINAL_FOLLOWUP_TOPIC,
  runTerminalFollowupKey,
  type ActiveRunStatus,
  type RunStatus,
  type RunTerminalFollowupJobPayload,
  type RunTerminalNoticePolicy,
  type RunTerminalOutcome,
} from '@nessie/schemas'

import { enqueueQueueJob } from './queue.js'
import { ACTIVE_RUN_STATUSES, runRecoveryPredicateSql, type RunRecoveryPredicate } from './run-recovery.js'

// The one terminal transition of a run (docs/plans/2026-10-12-run-liveness-and-ownership.md,
// I2, I3, D2). Every path that ends a run — completion, failure, Stop, expiry,
// recovery — calls `transitionRunTerminal` inside its own transaction, beside the
// writes that must stay atomic with the ending (an approval's, a card's or a
// continuation's closure, a delegation's cancellation): those coupled writes
// remain the caller's, in the same transaction, and run only when the
// transition won. Everything that may happen after commit is the keyed
// `run.terminal.followup` job this inserts, never a second status write.

/**
 * Who may end the run, checked on the locked row in the same statement that
 * ends it:
 *
 * - `executor`: the caller holds the run's executor epoch (`runs.executor_token`
 *   equals `token`, status `running`). Completion and the executor's own
 *   failure and Stop paths.
 * - `recovery`: a named predicate from `run-recovery.ts` holds — nobody
 *   executes the run, its Stop deadline passed, or the state table finds no
 *   recovery path. API Stop of a run without a live executor, claim-time Stop,
 *   pre-claim endings, the Stop watchdog and the reconciliation handler.
 * - `waiting`: the run is still suspended in the expected status (and, when
 *   given, on the expected `wait_ref`). Continuation, approval and card expiry,
 *   and Stop of a suspended run. `waitRef` is optional because runs suspended
 *   before `runs.wait_ref` existed carry none.
 */
export type RunTerminalGuard =
  | { kind: 'executor'; token: string }
  | { kind: 'recovery'; predicate: RunRecoveryPredicate }
  | { kind: 'waiting'; status: 'waiting_approval' | 'waiting_input'; waitRef?: string }

export type RunTerminalTransitionInput = {
  runId: string
  /** The outcome the caller asks for; precedence decides what is committed. */
  outcome: RunTerminalOutcome
  notice: RunTerminalNoticePolicy
  guard: RunTerminalGuard
}

/**
 * `won: true` — this call ended the run: the status is committed with the
 * caller's transaction, `finished_at` set, `executor_token` cleared, the wait
 * closed, and the follow-up inserted. `outcome` is the committed one, which an
 * explicit Stop may have turned from `failed` into `cancelled`.
 *
 * `won: false` — another ending got there first, or the guard does not hold.
 * Nothing was written. `status` is the run's current status (null: no such run).
 */
export type RunTerminalTransition =
  | {
    won: true
    outcome: RunTerminalOutcome
    priorStatus: ActiveRunStatus
    notice: RunTerminalNoticePolicy
  }
  | { won: false; status: RunStatus | null }

/** What `transitionRunTerminal` needs of its client: a transaction's raw-SQL surface. */
export type RunTerminalTransactionClient = Pick<Prisma.TransactionClient, '$queryRaw' | '$executeRaw'>

const guardSql = (guard: RunTerminalGuard): Prisma.Sql => {
  switch (guard.kind) {
    case 'executor':
      return Prisma.sql`runs.status = 'running' AND runs.executor_token = ${guard.token}::uuid`
    case 'recovery':
      return runRecoveryPredicateSql(guard.predicate, 'runs')
    case 'waiting':
      return guard.waitRef === undefined
        ? Prisma.sql`runs.status = ${guard.status}::"RunStatus"`
        : Prisma.sql`runs.status = ${guard.status}::"RunStatus" AND runs.wait_ref = ${guard.waitRef}`
  }
}

/**
 * The notice a committed outcome owes. A failure that an explicit Stop turned
 * into `cancelled` owes the Stop notice, not the failure's; every other policy
 * is the caller's as given.
 */
const noticeForOutcome = (
  requested: RunTerminalTransitionInput,
  committed: RunTerminalOutcome,
): RunTerminalNoticePolicy =>
  requested.outcome === 'failed' && committed === 'cancelled' && requested.notice.kind === 'notice'
    ? { kind: 'notice', key: 'cancelled' }
    : requested.notice

/**
 * End a run, once, inside the caller's transaction.
 *
 * Precedence (I3) is fixed here rather than at each call site:
 *
 * - Only an active run can end, so the first terminal commit wins and every
 *   later one loses: a completion committed before a late Stop, expiry or
 *   recovery keeps `completed`, and among failures the first committed wins.
 * - An explicit Stop beats a failure: a `failed` requested for a run whose
 *   `cancel_requested_at` is set commits `cancelled`.
 * - A requested `completed` stays `completed` even with a Stop pending: the
 *   answer exists.
 *
 * The run row is locked first, in a statement of its own, so the guard below is
 * evaluated on a fresh snapshot taken after every write that held the row
 * committed — a recovery guard reading `queue_jobs` sees a job enqueued while it
 * waited. The status CAS, the follow-up insert and the caller's coupled writes
 * then commit or roll back together.
 *
 * Must run inside a transaction: called on a bare client the lock would end
 * with its own statement and the follow-up would not be atomic with the
 * status, so that is refused.
 */
export const transitionRunTerminal = async (
  tx: RunTerminalTransactionClient,
  input: RunTerminalTransitionInput,
): Promise<RunTerminalTransition> => {
  if ('$transaction' in tx) {
    throw new Error('transitionRunTerminal must run inside the caller\'s transaction')
  }
  const locked = await tx.$queryRaw<{ status: RunStatus }[]>(Prisma.sql`
    SELECT status FROM runs WHERE id = ${input.runId}::uuid FOR UPDATE
  `)
  const current = locked[0]?.status ?? null
  if (current === null || !(ACTIVE_RUN_STATUSES as readonly string[]).includes(current)) {
    return { won: false, status: current }
  }
  const ended = await tx.$queryRaw<{ outcome: RunTerminalOutcome; prior_status: ActiveRunStatus }[]>(Prisma.sql`
    UPDATE runs
    SET status = (CASE
          WHEN ${input.outcome} = 'failed' AND runs.cancel_requested_at IS NOT NULL THEN 'cancelled'
          ELSE ${input.outcome}
        END)::"RunStatus",
        finished_at = now(),
        executor_token = NULL,
        wait_kind = NULL,
        wait_ref = NULL,
        wait_expires_at = NULL
    WHERE runs.id = ${input.runId}::uuid
      AND runs.status IN (${Prisma.raw(ACTIVE_RUN_STATUSES.map((status) => `'${status}'`).join(', '))})
      AND ${guardSql(input.guard)}
    RETURNING runs.status::text AS outcome, ${current}::text AS prior_status
  `)
  const row = ended[0]
  if (!row) return { won: false, status: current }
  const notice = noticeForOutcome(input, row.outcome)
  const payload: RunTerminalFollowupJobPayload = {
    notice,
    outcome: row.outcome,
    priorStatus: row.prior_status,
    runId: input.runId,
  }
  await enqueueQueueJob(tx, {
    idempotencyKey: runTerminalFollowupKey(input.runId),
    maxAttempts: 10,
    payload,
    topic: RUN_TERMINAL_FOLLOWUP_TOPIC,
  })
  return { won: true, notice, outcome: row.outcome, priorStatus: row.prior_status }
}
