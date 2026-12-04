import { Prisma, type PrismaClient, type Run } from '@prisma/client'
import { z } from 'zod'
import { GoalLimitsSchema, type GoalLimits } from '@nessie/schemas'
import { parseGoalMetadata, goalView } from './goal-policy.js'
import { reserveRunInvocation, settleRunInvocation, liveRunInvocationIds, closeExpiredRunInvocation,
  abandonedRunInvocationIds, adoptAbandonedRunInvocations, type RunInvocationExecution } from './run-invocation-ownership.js'

export const DEFAULT_GOAL_LIMITS: GoalLimits = {}
const Reservation = z.object({
  invocationId: z.string(), tokens: z.number().int().nonnegative(), calls: z.number().int().nonnegative(),
  toolCalls: z.number().int().nonnegative(), activeMs: z.number().int().nonnegative(),
  state: z.enum(['reserved', 'confirmed', 'unknown', 'unused']),
  orchestration: z.boolean().optional(),
  unboundedTokens: z.literal(true).optional(), unboundedActiveMs: z.literal(true).optional(),
}).strict()
const InferenceDenial = z.object({
  invocationId: z.string(), code: z.string(), recordedAt: z.string().datetime(),
  tokenLimit: z.number().int().positive().optional(), tokensUsed: z.number().int().nonnegative(),
  inputTokensReserved: z.number().int().nonnegative(), outputTokensRequested: z.number().int().positive().optional(),
  minimumOutputTokensReserved: z.literal(1), completionTokensReserved: z.number().int().nonnegative(),
  inputCannotFit: z.boolean(),
}).strict()
export type RootInferenceDenial = z.infer<typeof InferenceDenial>
const Budget = z.object({
  limits: GoalLimitsSchema, createdAt: z.string().datetime(),
  reservations: z.array(Reservation),
}).strict()
export const GoalBudgetStateSchema = Budget
export type GoalBudgetState = z.infer<typeof Budget>
export const initialGoalBudget = (limits: GoalLimits = DEFAULT_GOAL_LIMITS): GoalBudgetState => ({
  limits: GoalLimitsSchema.parse(limits), createdAt: new Date().toISOString(), reservations: [],
})
/** Explicit first Goal admission keeps all prior/unknown physical-run liabilities. */
export const admitInitialGoalBudget = (prior: unknown, limits: GoalLimits = DEFAULT_GOAL_LIMITS): GoalBudgetState => {
  if (prior === null || prior === undefined) throw new GoalBudgetError('ROOT_ALLOWANCE_MISSING',
    'Initialize the existing root with authoritative usage before admitting a goal')
  const admitted = initialGoalBudget(limits)
  const previous = Budget.parse(prior)
  for (const key of Object.keys(previous.limits) as (keyof GoalLimits)[]) {
    const captured = previous.limits[key]
    if (captured !== undefined) admitted.limits[key] = Math.min(captured, limits[key] ?? captured)
  }
  admitted.createdAt = previous.createdAt
  admitted.reservations = previous.reservations
  return admitted
}
export class GoalBudgetError extends Error {
  constructor(public readonly code: string, message: string,
    public readonly inferenceDenial?: RootInferenceDenial) { super(message) }
}
type RootUsage = { tokens: number; calls: number; toolCalls: number; activeMs: number }
const ROOT_BUDGET_TX_OPTIONS = { maxWait: 10_000, timeout: 15_000 } as const

/** Retry rolled-back database locks or expired interactive transactions (`P2028`, `P2034`). */
const withRootBudgetTransaction = async <T>(
  prisma: PrismaClient, work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prisma.$transaction(work, ROOT_BUDGET_TX_OPTIONS)
    } catch (error) {
      const retryable = error instanceof Prisma.PrismaClientKnownRequestError
        && (error.code === 'P2028' || error.code === 'P2034')
      if (!retryable || attempt >= 2) throw error
    }
  }
}

/** The common goal/root lock order; acquiring a lock does not admit usage or work. */
export const lockRootAccountingScopeInTransaction = async (tx: Prisma.TransactionClient,
  root: Pick<Run, 'id' | 'goalOwnerId' | 'goalOwnerKind'>): Promise<void> => {
  if (root.goalOwnerKind && root.goalOwnerId) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`goal:${root.goalOwnerKind}:${root.goalOwnerId}`}, 0))`
  }
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`root-budget:${root.id}`}, 0))`
}

const lockedRoot = async (tx: Prisma.TransactionClient, rootRunId: string, initialLimits?: GoalLimits,
  initialUsage?: RootUsage) => {
  const root = await tx.run.findUniqueOrThrow({ where: { id: rootRunId } })
  await lockRootAccountingScopeInTransaction(tx, root)
  const current = await tx.run.findUniqueOrThrow({ where: { id: rootRunId } })
  if (current.goalOwnerId !== root.goalOwnerId || current.goalOwnerKind !== root.goalOwnerKind) {
    throw new GoalBudgetError('ROOT_OWNER_CHANGED', 'Root ownership changed; retry before dispatch')
  }
  if (!root.goalOwnerKind || !root.goalOwnerId) {
    if (!current.goalBudgetState && (!initialLimits || !initialUsage)) {
      throw new GoalBudgetError('ROOT_ALLOWANCE_MISSING',
        'The existing run requires an admitted technical accounting state')
    }
    const budget = current.goalBudgetState ? Budget.parse(current.goalBudgetState)
      : { ...initialGoalBudget(GoalLimitsSchema.parse(initialLimits)), createdAt: current.createdAt.toISOString(),
          reservations: [Reservation.parse({ ...initialUsage, invocationId: 'prior-root-usage', state: 'confirmed' })] }
    return { root: current, budget, owner: null, metadata: null }
  }
  const owner = root.goalOwnerKind === 'outcome_job'
    ? await tx.outcomeJob.findUniqueOrThrow({ where: { id: root.goalOwnerId } })
    : await tx.agentTicketWork.findUniqueOrThrow({ where: { id: root.goalOwnerId } })
  const metadata = parseGoalMetadata(owner.goalMetadata)
  if (!metadata) throw new GoalBudgetError('GOAL_ROOT_MISSING', 'Goal budget owner is missing')
  return { root: current, budget: Budget.parse(current.goalBudgetState), owner, metadata }
}

/**
 * Unknown liability stops further spending only when a live execution observed it.
 * An unknown whose owner is gone (`ABANDONED_INVOCATION_REASONS`) keeps its full
 * reserved amount in the aggregate and on its receipt, and the run carries on.
 */
const unknownUsageBlocks = async (tx: Prisma.TransactionClient, rootRunId: string,
  budget: GoalBudgetState): Promise<boolean> => {
  const unknown = budget.reservations.filter(reservation => reservation.state === 'unknown')
  if (!unknown.length) return false
  const abandoned = await abandonedRunInvocationIds(tx, { rootRunId,
    ids: unknown.map(reservation => reservation.invocationId) })
  return unknown.some(reservation => !abandoned.has(reservation.invocationId))
}

/** Existing opaque identity carries physical ownership without changing the budget JSON shape. */
export const rootInferenceInvocationId = (runId: string, invocationId: string): string =>
  `inference:${runId}:${invocationId}`

/**
 * A fenced takeover settles what its predecessor left; it never waits for a dead executor.
 * Exact receipts settle; a live lease is waited for; anything else closes unknown with its
 * full liability and is adopted, so the run resumes in place instead of failing.
 */
export const assertPhysicalRunResumeSettled = async (prisma: PrismaClient, input: {
  rootRunId: string; runId: string; includeAnonymous: boolean; executorToken: string
}): Promise<void> => {
  const blocker = await withRootBudgetTransaction(prisma, async tx => {
    const { root, budget } = await lockedRoot(tx, input.rootRunId)
    const owned = budget.reservations.filter(reservation =>
      reservation.invocationId.startsWith(`inference:${input.runId}:`)
        || reservation.invocationId.startsWith(`tool:${input.runId}:`)
        || (input.includeAnonymous && !reservation.invocationId.startsWith('inference:')
          && !reservation.invocationId.startsWith('tool:')))
    const unsettled = owned.filter(reservation => reservation.state === 'reserved')
    if (unsettled.length || owned.some(reservation => reservation.state === 'unknown')) {
      // The same row lock as the claim orders reconciliation against another takeover.
      const held = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT id FROM runs WHERE id = ${input.runId}::uuid
          AND executor_token = ${input.executorToken}::uuid AND status = 'running' FOR UPDATE`)
      if (!held.length) return 'ROOT_EXECUTOR_CHANGED'
    }
    if (unsettled.length) {
      // Renewal and expiry classification share the invocation row lock. Re-read
      // after a heartbeat commits so a renewed predecessor cannot become unknown.
      await tx.$queryRaw(Prisma.sql`SELECT id FROM run_invocations
        WHERE root_run_id = ${input.rootRunId}::uuid AND run_id = ${input.runId}::uuid
          AND id IN (${Prisma.join(unsettled.map(reservation => reservation.invocationId))}) FOR UPDATE`)
      const receipts = await tx.runInvocation.findMany({ where: {
        id: { in: unsettled.map(reservation => reservation.invocationId) },
        rootRunId: input.rootRunId, runId: input.runId,
      } })
      const live = receipts.some(receipt => receipt.state === 'reserved')
        ? await liveRunInvocationIds(tx, { ...input, ids: unsettled.map(reservation => reservation.invocationId) })
        : new Set<string>()
      if (receipts.some(receipt => receipt.state === 'reserved'
        && (receipt.executorToken === input.executorToken || live.has(receipt.id)))) {
        return 'GOAL_CAPACITY_HELD'
      }
      for (const reservation of unsettled) {
        const receipt = receipts.find(row => row.id === reservation.invocationId)
        // Legacy JSON has no evidence identity. Never guess from a nearby ledger row,
        // elapsed time, a sibling's receipt, or a missing provider response.
        reservation.state = 'unknown'
        if (receipt?.state === 'reserved') await closeExpiredRunInvocation(tx, {
          id: receipt.id, rootRunId: input.rootRunId, runId: input.runId,
        })
        if (receipt?.state !== 'confirmed' || receipt.kind !== (reservation.calls ? 'inference' : 'tool')) continue
        const amounts = [receipt.actualTokens, receipt.actualCalls, receipt.actualToolCalls, receipt.actualActiveMs]
        if (amounts.some(amount => amount === null || !Number.isSafeInteger(Number(amount)) || Number(amount) < 0)) {
          continue
        }
        const [tokens, calls, toolCalls, activeMs] = amounts.map(Number) as [number, number, number, number]
        if ((!reservation.unboundedTokens && tokens > reservation.tokens) || calls > reservation.calls
          || toolCalls > reservation.toolCalls || (!reservation.unboundedActiveMs && activeMs > reservation.activeMs)) {
          Object.assign(reservation, { tokens: Math.max(tokens, reservation.tokens),
            calls: Math.max(calls, reservation.calls), toolCalls: Math.max(toolCalls, reservation.toolCalls),
            activeMs: Math.max(activeMs, reservation.activeMs) })
          continue
        }
        Object.assign(reservation, { state: 'confirmed', tokens, calls, toolCalls, activeMs })
      }
      await tx.run.update({ where: { id: root.id }, data: { goalBudgetState: budget as Prisma.InputJsonValue } })
    }
    // Nothing of this physical run is live any more: every unknown here was left by an
    // execution that drained, crashed or was handed back. Keep it as liability, adopt it.
    const unknown = owned.filter(reservation => reservation.state === 'unknown')
    if (!unknown.length) return null
    await adoptAbandonedRunInvocations(tx, { rootRunId: input.rootRunId, runId: input.runId,
      executorToken: input.executorToken, reservations: unknown })
    const abandoned = await abandonedRunInvocationIds(tx, { rootRunId: input.rootRunId,
      ids: unknown.map(reservation => reservation.invocationId) })
    return unknown.some(reservation => !abandoned.has(reservation.invocationId)) ? 'GOAL_USAGE_UNKNOWN' : null
  })
  // Throw after commit: rolling back would restore the same infinite receipt wait.
  if (blocker) throw new GoalBudgetError(blocker, blocker === 'ROOT_EXECUTOR_CHANGED'
    ? 'Physical execution ownership changed before recovery'
    : 'Prior physical execution usage is unknown; it cannot be replayed')
}

/** Capture a caller-proven baseline before setup utilities/tools; never manufactures an invocation. */
export const initializeRootBudget = async (prisma: PrismaClient, input: {
  rootRunId: string; initialLimits: GoalLimits; initialUsage: RootUsage
}): Promise<void> => withRootBudgetTransaction(prisma, async (tx) => {
  const { root, budget } = await lockedRoot(tx, input.rootRunId, input.initialLimits, input.initialUsage)
  if (!root.goalBudgetState || !root.goalBudgetRootRunId) await tx.run.update({ where: { id: root.id },
    data: { goalBudgetState: budget as Prisma.InputJsonValue, goalBudgetRootRunId: root.id } })
})

/** A claimed human pause resume reopens the same ordinary envelope without changing usage. */
export const resumeOrdinaryRootPause = async (tx: Prisma.TransactionClient, rootRunId: string,
  sourceRunId: string): Promise<void> => {
  const { root, owner } = await lockedRoot(tx, rootRunId)
  // Explicit Goal state belongs to its owner controls, including for helper continuations.
  if (owner || root.goalOwnerKind || root.goalOwnerId) return
  let current = sourceRunId
  const visited = new Set<string>()
  while (current !== rootRunId) {
    if (visited.has(current)) return
    visited.add(current)
    const source = await tx.run.findUnique({ where: { id: current } })
    if (!source || source.delegationInvocationId || !source.continuationOfRunId) return
    current = source.continuationOfRunId
  }
  if (root.cancelRequestedAt || ['cancelled', 'failed'].includes(root.status)) {
    throw new GoalBudgetError('ROOT_STOPPED', 'Stopped root work cannot resume through a pause checkpoint')
  }
  if (root.pauseRequestedAt) await tx.run.update({ where: { id: root.id },
    data: { pauseRequestedAt: null, pauseRequestedByUserId: null } })
}

export type RootInferenceReservationInput = {
  rootRunId: string; invocationId: string; inputTokens: number; maxOutputTokens?: number;
  toolCalls?: number; activeMs?: number; child?: boolean; initialLimits?: GoalLimits; initialUsage?: RootUsage;
  execution?: RunInvocationExecution
}

/** Shares the root reservation commit with durable executor attempt publication. */
export const reserveRootInferenceInTransaction = async (
  tx: Prisma.TransactionClient, input: RootInferenceReservationInput,
): Promise<{ maxOutputTokens?: number; maxActiveMs?: number; reservationId: string }> => {
  const { root, budget, owner, metadata } = await lockedRoot(tx, input.rootRunId, input.initialLimits,
    input.initialUsage)
  const previous = budget.reservations.find((r) => r.invocationId === input.invocationId)
  if (previous) throw new GoalBudgetError('GOAL_INVOCATION_REPLAY', 'A dispatched invocation cannot be spent twice')
  const state = owner && metadata ? goalView({ kind: root.goalOwnerKind as 'outcome_job' | 'ticket_work',
    id: owner.id }, owner.status, metadata).state : root.cancelRequestedAt || root.pauseRequestedAt
    || ['cancelled', 'failed'].includes(root.status) ? 'blocked' : 'active'
  if (state !== 'active') throw new GoalBudgetError('GOAL_NOT_ACTIVE', 'Goal spending is suspended')
  if (await unknownUsageBlocks(tx, root.id, budget)) {
    throw new GoalBudgetError('GOAL_USAGE_UNKNOWN', 'Unknown execution usage must be reconciled before spending')
  }
  const boundedInput = z.number().int().nonnegative().parse(input.inputTokens)
  const requestedOutput = z.number().int().positive().optional().parse(input.maxOutputTokens)
  const requestedTime = z.number().int().positive().optional().parse(input.activeMs)
  // Stored cumulative limits are advice, including on existing roots.
  const amount = Reservation.parse({ invocationId: input.invocationId, state: 'reserved', calls: 1,
    tokens: boundedInput + (requestedOutput ?? 0), toolCalls: input.toolCalls ?? 0, activeMs: requestedTime ?? 0,
    ...(requestedOutput === undefined ? { unboundedTokens: true } : {}),
    ...(requestedTime === undefined ? { unboundedActiveMs: true } : {}) })
  budget.reservations.push(amount)
  await reserveRunInvocation(tx, { execution: input.execution, rootRunId: root.id,
    id: input.invocationId, kind: 'inference', amount })
  await tx.run.update({ where: { id: root.id }, data: { goalBudgetState: budget as Prisma.InputJsonValue } })
  return { maxOutputTokens: requestedOutput, maxActiveMs: requestedTime, reservationId: input.invocationId }
}

/** Technical allowance only. UOA remains the customer-credit authority. */
export const reserveRootInference = async (prisma: PrismaClient, input: RootInferenceReservationInput
): Promise<{ maxOutputTokens?: number; maxActiveMs?: number; reservationId: string }> =>
withRootBudgetTransaction(prisma, (tx) => reserveRootInferenceInTransaction(tx, input))
  .catch(async (error: unknown) => {
  if (error instanceof GoalBudgetError && error.inferenceDenial) {
    try {
      await withRootBudgetTransaction(prisma, async tx => {
        const { root } = await lockedRoot(tx, input.rootRunId)
        await tx.run.update({ where: { id: root.id }, data: {
          inferenceAllowanceDenial: InferenceDenial.parse(error.inferenceDenial) as Prisma.InputJsonValue,
        } })
      })
    } catch {
      // Diagnostics cannot replace the original admission refusal or authorize a dispatch.
      console.warn('[root-budget] Failed to persist inference denial snapshot')
    }
  }
  await suspendGoalBudget(prisma, input.rootRunId, error)
  throw error
})

/** Unknown outcomes retain their full liability. Only confirmed non-dispatch releases it. */
export type RootSettlement = {
  rootRunId: string; invocationId: string; status: 'confirmed' | 'unknown' | 'unused';
  inputTokens?: number; outputTokens?: number; toolCalls?: number; activeMs?: number; execution?: RunInvocationExecution
}
const settleRootReservationInTransaction = async (tx: Prisma.TransactionClient, input: RootSettlement,
  knownToolEffect = false): Promise<void> => {
  for (const amount of [input.inputTokens, input.outputTokens, input.toolCalls, input.activeMs]) {
    if (amount !== undefined) z.number().int().nonnegative().parse(amount)
  }
  const { root, budget } = await lockedRoot(tx, input.rootRunId)
  const reservation = budget.reservations.find((r) => r.invocationId === input.invocationId)
  if (!reservation) throw new GoalBudgetError('GOAL_RESERVATION_MISSING', 'The invocation has no reservation')
  if (reservation.state === 'confirmed' || reservation.state === 'unused') return
  if (input.status === 'confirmed' && (input.inputTokens === undefined || input.outputTokens === undefined
    || input.activeMs === undefined)) {
    reservation.state = 'unknown'
  } else if (input.status === 'confirmed') {
    const actual = Reservation.parse({ ...reservation, state: 'confirmed',
      tokens: (input.inputTokens ?? 0) + (input.outputTokens ?? 0),
      toolCalls: input.toolCalls ?? 0, activeMs: input.activeMs ?? 0 })
    if (!knownToolEffect && ((!reservation.unboundedTokens && actual.tokens > reservation.tokens)
      || actual.toolCalls > reservation.toolCalls
      || (!reservation.unboundedActiveMs && actual.activeMs > reservation.activeMs))) {
      Object.assign(reservation, { state: 'unknown',
        tokens: Math.max(actual.tokens, reservation.tokens), calls: Math.max(actual.calls, reservation.calls),
        toolCalls: Math.max(actual.toolCalls, reservation.toolCalls),
        activeMs: Math.max(actual.activeMs, reservation.activeMs) })
      await settleRunInvocation(tx, { execution: input.execution, rootRunId: root.id, id: input.invocationId,
        state: 'unknown', actual })
      await tx.run.update({ where: { id: root.id }, data: { goalBudgetState: budget as Prisma.InputJsonValue } })
      return // Retain liability; refuse subsequent inference instead of treating overage as zero.
    }
    Object.assign(reservation, actual)
  } else if (input.status === 'unused') {
    Object.assign(reservation, { state: 'unused', tokens: 0, calls: 0, toolCalls: 0, activeMs: 0 })
  } else reservation.state = 'unknown'
  const settled = Reservation.parse(reservation)
  const accepted = await settleRunInvocation(tx, { execution: input.execution, rootRunId: root.id,
    id: input.invocationId, state: settled.state === 'confirmed' ? 'confirmed'
      : settled.state === 'unused' ? 'unused' : 'unknown',
    ...(settled.state === 'confirmed' || settled.state === 'unused' ? { actual: settled } : {}) })
  if (!accepted) {
    const prior = Budget.parse(root.goalBudgetState).reservations.find(r => r.invocationId === input.invocationId)!
    Object.assign(reservation, { ...prior, state: 'unknown', tokens: Math.max(prior.tokens, reservation.tokens),
      calls: Math.max(prior.calls, reservation.calls), toolCalls: Math.max(prior.toolCalls, reservation.toolCalls),
      activeMs: Math.max(prior.activeMs, reservation.activeMs) })
  }
  await tx.run.update({ where: { id: root.id }, data: { goalBudgetState: budget as Prisma.InputJsonValue } })
}

const settleRootReservation = async (prisma: PrismaClient, input: RootSettlement,
  knownToolEffect = false): Promise<void> => {
  // Retry only this idempotent database settlement, with the original receipt
  // and usage. Never repeat admission, inference or a dispatched tool effect.
  await withRootBudgetTransaction(prisma, tx => settleRootReservationInTransaction(tx, input, knownToolEffect))
}

/** Acquire the ordinary root/goal locks before locking a receipt attempt row. */
export const lockRootInferenceReservationInTransaction = async (
  tx: Prisma.TransactionClient, rootRunId: string,
): Promise<void> => { await lockedRoot(tx, rootRunId) }

export const readRootInferenceReservationState = async (
  tx: Prisma.TransactionClient, rootRunId: string, invocationId: string,
): Promise<'reserved' | 'confirmed' | 'unknown' | 'unused' | null> => {
  const { budget } = await lockedRoot(tx, rootRunId)
  return budget.reservations.find((reservation) => reservation.invocationId === invocationId)?.state ?? null
}

/** Receipt-only reconciliation settles its original reservation without readmission. */
export const settleRootInferenceInTransaction = (tx: Prisma.TransactionClient, input: RootSettlement): Promise<void> =>
  settleRootReservationInTransaction(tx, input)

export const settleRootInference = (prisma: PrismaClient, input: RootSettlement): Promise<void> =>
  settleRootReservation(prisma, input)

/** Reserve before effects. Replay identifies a collision; only the effect ledger proves cached completion. */
export const reserveRootToolCall = async (prisma: PrismaClient, input: {
  rootRunId: string; runId: string; toolCallId: string; child?: boolean; activeMs?: number; orchestration?: boolean;
  execution?: RunInvocationExecution
}): Promise<{ maxActiveMs?: number; reservationId: string; replay: boolean; orchestration: boolean }> =>
withRootBudgetTransaction(prisma, async (tx) => {
  const { root, budget, owner, metadata } = await lockedRoot(tx, input.rootRunId)
  const invocationId = `tool:${input.runId}:${input.toolCallId}`
  if (owner && metadata ? goalView({ kind: root.goalOwnerKind as 'outcome_job' | 'ticket_work',
    id: owner.id }, owner.status,
      metadata).state !== 'active' : Boolean(root.cancelRequestedAt || root.pauseRequestedAt)
      || ['cancelled', 'failed'].includes(root.status)) {
    throw new GoalBudgetError('GOAL_NOT_ACTIVE', 'Goal tool dispatch is suspended')
  }
  if (await unknownUsageBlocks(tx, root.id, budget)) {
    throw new GoalBudgetError('GOAL_USAGE_UNKNOWN', 'Unknown execution usage must be reconciled before spending')
  }
  const previous = budget.reservations.find((r) => r.invocationId === invocationId)
  if (previous) return { maxActiveMs: 0, reservationId: invocationId, replay: true,
    orchestration: Boolean(previous.orchestration) }
  const orchestration = Boolean(input.orchestration)
  const activeMs = orchestration ? 0 : z.number().int().positive().optional().parse(input.activeMs)
  const amount = Reservation.parse({ invocationId, state: 'reserved', tokens: 0, calls: 0, toolCalls: 1,
    activeMs: activeMs ?? 0, ...(activeMs === undefined ? { unboundedActiveMs: true } : {}), orchestration })
  budget.reservations.push(amount)
  await reserveRunInvocation(tx, { execution: input.execution, rootRunId: root.id, id: invocationId,
    kind: 'tool', amount })
  await tx.run.update({ where: { id: root.id }, data: { goalBudgetState: budget as Prisma.InputJsonValue } })
  return { maxActiveMs: activeMs, reservationId: invocationId, replay: false, orchestration }
}).catch(async (error: unknown) => {
  await suspendGoalBudget(prisma, input.rootRunId, error)
  throw error
})

/** Authoritative tool completion uses the same reservation, never a parallel effect or time ledger. */
export const settleRootToolCall = async (prisma: PrismaClient, input: {
  rootRunId: string; runId: string; toolCallId: string; status: 'confirmed' | 'unknown' | 'unused'; activeMs?: number;
  execution?: RunInvocationExecution
}): Promise<void> => {
  const root = await prisma.run.findUniqueOrThrow({ where: { id: input.rootRunId },
    select: { goalBudgetState: true } })
  const reservation = Budget.parse(root.goalBudgetState).reservations.find((r) =>
    r.invocationId === `tool:${input.runId}:${input.toolCallId}`)
  if (!reservation) throw new GoalBudgetError('GOAL_RESERVATION_MISSING', 'The tool has no reservation')
  await settleRootReservation(prisma, { rootRunId: input.rootRunId, execution: input.execution,
    invocationId: reservation.invocationId, status: input.status, inputTokens: 0, outputTokens: 0,
    toolCalls: 1, activeMs: reservation.orchestration ? 0 : input.activeMs }, true)
}

/** Why the root cannot spend, read with the same rule as admission; null when it can. */
export const goalBudgetBlocker = async (tx: Prisma.TransactionClient, rootRunId: string,
  raw: unknown): Promise<string | null> =>
  await unknownUsageBlocks(tx, rootRunId, Budget.parse(raw)) ? 'Execution usage must be reconciled before spending' : null

const suspendGoalBudget = async (prisma: PrismaClient, rootRunId: string, error: unknown): Promise<void> => {
  if (!(error instanceof GoalBudgetError) || !['GOAL_BUDGET_EXHAUSTED', 'GOAL_USAGE_UNKNOWN',
    'GOAL_WALL_LIMIT', 'GOAL_TOOL_LIMIT'].includes(error.code)) return
  const admission = await prisma.run.findUniqueOrThrow({ where: { id: rootRunId } })
  if (!admission.goalOwnerId || !admission.goalOwnerKind) return
  await withRootBudgetTransaction(prisma, async (tx) => {
    const { root, owner, metadata } = await lockedRoot(tx, rootRunId)
    if (!owner || !metadata) return
    if (metadata.suspension || ['completed', 'stopped', 'done', 'cancelled'].includes(owner.status)) return
    metadata.suspension = { reason: 'budget', detail: error.message }
    const data = { goalMetadata: metadata as Prisma.InputJsonValue }
    if (root.goalOwnerKind === 'outcome_job') await tx.outcomeJob.update({ where: { id: owner.id }, data })
    else await tx.agentTicketWork.update({ where: { id: owner.id }, data })
  })
}

// Goal callers use the same root reservation implementation as ordinary helpers.
export const reserveGoalInference = reserveRootInference
export const settleGoalInference = settleRootInference
export const reserveGoalToolCall = reserveRootToolCall

export const settleGoalToolCall = settleRootToolCall
