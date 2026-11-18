import { Prisma, type PrismaClient } from '@prisma/client'

/** Independent of the run claim: an outstanding provider promise can outlive hand-back. */
export type RunInvocationExecution = { runId: string; executorToken: string }
export const RUN_INVOCATION_LEASE_MS = 120_000
export const RUN_INVOCATION_RENEW_MS = 30_000

type Amount = { tokens: number; calls: number; toolCalls: number; activeMs: number;
  unboundedTokens?: true; unboundedActiveMs?: true; orchestration?: boolean }

export class RunInvocationFencedError extends Error {
  readonly fatalToolExecution = true
  constructor(readonly runId: string) { super('Physical invocation ownership changed') }
}

/** Same transaction as the aggregate reservation, before any provider/effect dispatch. */
export const reserveRunInvocation = async (tx: Prisma.TransactionClient, input: {
  execution?: RunInvocationExecution; rootRunId: string; id: string; kind: 'inference' | 'tool'; amount: Amount
}): Promise<void> => {
  if (!input.execution) return
  const { runId, executorToken } = input.execution
  const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    WITH owner AS (
      SELECT id FROM runs WHERE id = ${runId}::uuid AND executor_token = ${executorToken}::uuid
        AND status = 'running' FOR UPDATE
    )
    INSERT INTO run_invocations (id, root_run_id, run_id, executor_token, kind,
      reserved_tokens, reserved_calls, reserved_tool_calls, reserved_active_ms, orchestration, reconcile_after)
    SELECT ${input.id}, ${input.rootRunId}::uuid, id, ${executorToken}::uuid, ${input.kind},
      ${input.amount.unboundedTokens ? null : input.amount.tokens}::bigint, ${input.amount.calls},
      ${input.amount.toolCalls}, ${input.amount.unboundedActiveMs ? null : input.amount.activeMs}::bigint,
      ${Boolean(input.amount.orchestration)}, now() + interval '2 minutes' FROM owner RETURNING id`)
  if (!rows.length) throw new RunInvocationFencedError(runId)
}

/** Refresh only a still-owned, unexpired invocation lease; never resurrect an abandoned one. */
export const renewRunInvocationLease = async (prisma: PrismaClient, input: {
  id: string; execution: RunInvocationExecution
}): Promise<boolean> => (await prisma.$executeRaw(Prisma.sql`
  UPDATE run_invocations SET reconcile_after = now() + interval '2 minutes', updated_at = now()
  WHERE id = ${input.id} AND run_id = ${input.execution.runId}::uuid
    AND executor_token = ${input.execution.executorToken}::uuid
    AND state = 'reserved' AND reconcile_after > now()`)) === 1

/** A late receipt enriches a closed invocation, but cannot reopen or release its liability. */
export const settleRunInvocation = async (tx: Prisma.TransactionClient, input: {
  execution?: RunInvocationExecution; rootRunId: string; id: string;
  state: 'confirmed' | 'unused' | 'unknown'; actual?: Amount
}): Promise<boolean> => {
  if (!input.execution) return true
  const state = input.state === 'unknown' ? 'closed_unknown' : input.state
  const rows = await tx.$queryRaw<{ state: string }[]>(Prisma.sql`
    UPDATE run_invocations SET
      state = CASE WHEN state = 'reserved' AND reconcile_after > now() THEN ${state} ELSE 'closed_unknown' END,
      closed_reason = CASE WHEN state = 'closed_unknown' THEN closed_reason
        WHEN reconcile_after <= now() THEN 'owner_lease_expired'
        WHEN ${state} = 'closed_unknown' THEN 'outcome_unknown' ELSE NULL END,
      actual_tokens = GREATEST(${input.actual?.tokens ?? null}::bigint, actual_tokens),
      actual_calls = GREATEST(${input.actual?.calls ?? null}::integer, actual_calls),
      actual_tool_calls = GREATEST(${input.actual?.toolCalls ?? null}::integer, actual_tool_calls),
      actual_active_ms = GREATEST(${input.actual?.activeMs ?? null}::bigint, actual_active_ms),
      settled_at = COALESCE(settled_at, now()), updated_at = now()
    WHERE id = ${input.id} AND root_run_id = ${input.rootRunId}::uuid
      AND run_id = ${input.execution.runId}::uuid AND executor_token = ${input.execution.executorToken}::uuid
      AND state IN ('reserved', 'closed_unknown') RETURNING state`)
  if (!rows.length) throw new RunInvocationFencedError(input.execution.runId)
  return rows[0]?.state === state && state !== 'closed_unknown'
}

export const liveRunInvocationIds = async (tx: Prisma.TransactionClient, input: {
  rootRunId: string; runId: string; ids: string[]
}): Promise<Set<string>> => new Set((await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
  SELECT id FROM run_invocations WHERE root_run_id = ${input.rootRunId}::uuid AND run_id = ${input.runId}::uuid
    AND id IN (${Prisma.join(input.ids)}) AND state = 'reserved' AND reconcile_after > now()`)).map(row => row.id))

export const closeExpiredRunInvocation = async (tx: Prisma.TransactionClient, input: {
  id: string; rootRunId: string; runId: string
}): Promise<void> => {
  await tx.$executeRaw(Prisma.sql`UPDATE run_invocations SET state = 'closed_unknown',
    closed_reason = 'owner_lease_expired', settled_at = now(), updated_at = now()
    WHERE id = ${input.id} AND root_run_id = ${input.rootRunId}::uuid AND run_id = ${input.runId}::uuid
      AND state = 'reserved' AND (reconcile_after IS NULL OR reconcile_after <= now())`)
}

/**
 * The closures that mean an invocation's owner is gone rather than that a live
 * execution observed an unknown outcome: its lease lapsed (the worker died or was
 * replaced), or a successor took the run over and adopted what it left. Both keep
 * their conservative liability; neither stops the run that carries on.
 */
export const ABANDONED_INVOCATION_REASONS = ['owner_lease_expired', 'execution_abandoned'] as const

type AdoptedReservation = Amount & { invocationId: string }

/**
 * A takeover adopts every unknown outcome its predecessor executions left on this
 * physical run: a missing receipt (local attempts and legacy reservations carry
 * none) is written closed, and an unknown its predecessor settled is marked adopted.
 * The reserved amounts stay as liability. A receipt in any other state, or one that
 * belongs to another run or root, is inconsistent evidence and is left as it is.
 */
export const adoptAbandonedRunInvocations = async (tx: Prisma.TransactionClient, input: {
  rootRunId: string; runId: string; executorToken: string; reservations: AdoptedReservation[]
}): Promise<void> => {
  for (const reservation of input.reservations) {
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO run_invocations (id, root_run_id, run_id, executor_token, kind, state,
        reserved_tokens, reserved_calls, reserved_tool_calls, reserved_active_ms, orchestration,
        closed_reason, settled_at)
      VALUES (${reservation.invocationId}, ${input.rootRunId}::uuid, ${input.runId}::uuid, NULL,
        ${reservation.calls ? 'inference' : 'tool'}, 'closed_unknown',
        ${reservation.unboundedTokens ? null : reservation.tokens}::bigint, ${reservation.calls},
        ${reservation.toolCalls}, ${reservation.unboundedActiveMs ? null : reservation.activeMs}::bigint,
        ${Boolean(reservation.orchestration)}, 'execution_abandoned', now())
      ON CONFLICT (id) DO UPDATE SET closed_reason = 'execution_abandoned', updated_at = now()
      WHERE run_invocations.root_run_id = EXCLUDED.root_run_id AND run_invocations.run_id = EXCLUDED.run_id
        AND run_invocations.state = 'closed_unknown'
        AND run_invocations.closed_reason IS DISTINCT FROM 'owner_lease_expired'
        AND run_invocations.executor_token IS DISTINCT FROM ${input.executorToken}::uuid`)
  }
}

/** The unknown reservations of a root whose owner is gone; every other unknown still blocks spending. */
export const abandonedRunInvocationIds = async (tx: Prisma.TransactionClient, input: {
  rootRunId: string; ids: string[]
}): Promise<Set<string>> => {
  if (!input.ids.length) return new Set()
  const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT id FROM run_invocations WHERE root_run_id = ${input.rootRunId}::uuid
      AND id IN (${Prisma.join(input.ids)}) AND state = 'closed_unknown'
      AND closed_reason IN (${Prisma.join([...ABANDONED_INVOCATION_REASONS])})`)
  return new Set(rows.map(row => row.id))
}
