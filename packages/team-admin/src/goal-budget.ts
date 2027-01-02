import { Prisma, type PrismaClient, type Run } from '@prisma/client'
import { z } from 'zod'
import { GoalLimitsSchema, type GoalLimits } from '@nessie/schemas'
import { hasClaimedExpiredWait } from './expired-wait-claim.js'
import { parseGoalMetadata, goalView } from './goal-policy.js'
import { reserveRunInvocation, settleRunInvocation, liveRunInvocationIds, closeExpiredRunInvocation,
  adoptAbandonedRunInvocations, type RunInvocationExecution } from './run-invocation-ownership.js'

export { hasClaimedExpiredWait }

export const DEFAULT_GOAL_LIMITS: GoalLimits = {}
const Reservation = z.object({
  invocationId: z.string(), tokens: z.number().int().nonnegative(), calls: z.number().int().nonnegative(),
  toolCalls: z.number().int().nonnegative(), activeMs: z.number().int().nonnegative(),
  state: z.enum(['reserved', 'confirmed', 'unknown', 'unused']),
  orchestration: z.boolean().optional(),
  unboundedTokens: z.literal(true).optional(), unboundedActiveMs: z.literal(true).optional(),
}).strict()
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
  constructor(public readonly code: string, message: string) { super(message) }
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

/** Existing opaque identity carries physical ownership without changing the budget JSON shape. */
export const rootInferenceInvocationId = (runId: string, invocationId: string): string =>
  `inference:${runId}:${invocationId}`

/**
 * A fenced takeover settles what its predecessor left; it never waits for a dead executor.
 * Exact receipts settle; a live lease is waited for; anything else closes unknown with its
 * full liability and is adopted, so the run resumes in place instead of failing. Unknown
 * usage is liability, never a refusal: the successor keeps spending whatever it records.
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
    if (unknown.length) await adoptAbandonedRunInvocations(tx, { rootRunId: input.rootRunId,
      runId: input.runId, executorToken: input.executorToken, reservations: unknown })
    return null
  })
  // Throw after commit: rolling back would restore the same infinite receipt wait.
  if (blocker) throw new GoalBudgetError(blocker, blocker === 'ROOT_EXECUTOR_CHANGED'
    ? 'Physical execution ownership changed before recovery'
    : 'A live execution still holds this run\'s reserved capacity')
}

/** Capture a caller-proven baseline before setup utilities/tools; never manufactures an invocation. */
export const initializeRootBudget = async (prisma: PrismaClient, input: {
  rootRunId: string; initialLimits: GoalLimits; initialUsage: RootUsage
}): Promise<void> => withRootBudgetTransaction(prisma, async (tx) => {
  const { root, budget } = await lockedRoot(tx, input.rootRunId, input.initialLimits, input.initialUsage)
  if (!root.goalBudgetState || !root.goalBudgetRootRunId) await tx.run.update({ where: { id: root.id },
    data: { goalBudgetState: budget as Prisma.InputJsonValue, goalBudgetRootRunId: root.id } })
})

const ordinaryRootStopped = async (tx: Prisma.TransactionClient, root: Run, runId?: string) =>
  Boolean(root.cancelRequestedAt) || root.status === 'cancelled'
    || root.status === 'failed' && !await hasClaimedExpiredWait(tx, root.id, runId)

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
  if (await ordinaryRootStopped(tx, root, sourceRunId)) {
    throw new GoalBudgetError('ROOT_STOPPED', 'Stopped root work cannot resume through a pause checkpoint')
  }
  if (root.pauseRequestedAt) await tx.run.update({ where: { id: root.id },
    data: { pauseRequestedAt: null, pauseRequestedByUserId: null } })
}

export type RootInferenceReservationInput = {
  runId?: string; rootRunId: string; invocationId: string; inputTokens: number; maxOutputTokens?: number;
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
  const spendingId = input.runId && (!input.execution || input.execution.runId === input.runId)
    && input.invocationId.startsWith(rootInferenceInvocationId(input.runId, '')) ? input.runId : undefined
  const state = owner && metadata ? goalView({ kind: root.goalOwnerKind as 'outcome_job' | 'ticket_work',
    id: owner.id }, owner.status, metadata).state : root.pauseRequestedAt
    || await ordinaryRootStopped(tx, root, spendingId) ? 'blocked' : 'active'
  if (state !== 'active') throw new GoalBudgetError('GOAL_NOT_ACTIVE', 'Goal spending is suspended')
  // Stored cumulative limits and unknown liabilities are advice and metering, never a refusal.
  const boundedInput = z.number().int().nonnegative().parse(input.inputTokens)
  const requestedOutput = z.number().int().positive().optional().parse(input.maxOutputTokens)
  const requestedTime = z.number().int().positive().optional().parse(input.activeMs)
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

/** Technical metering only. UOA remains the customer-credit authority. */
export const reserveRootInference = async (prisma: PrismaClient, input: RootInferenceReservationInput
): Promise<{ maxOutputTokens?: number; maxActiveMs?: number; reservationId: string }> =>
  withRootBudgetTransaction(prisma, (tx) => reserveRootInferenceInTransaction(tx, input))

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
      return // Retain the larger liability instead of treating the overage as zero.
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
  const spendingId = !input.execution || input.execution.runId === input.runId ? input.runId : undefined
  if (owner && metadata ? goalView({ kind: root.goalOwnerKind as 'outcome_job' | 'ticket_work',
    id: owner.id }, owner.status,
      metadata).state !== 'active' : root.pauseRequestedAt
      || await ordinaryRootStopped(tx, root, spendingId)) {
    throw new GoalBudgetError('GOAL_NOT_ACTIVE', 'Goal tool dispatch is suspended')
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

// Goal callers use the same root reservation implementation as ordinary helpers.
export const reserveGoalInference = reserveRootInference
export const settleGoalInference = settleRootInference
export const reserveGoalToolCall = reserveRootToolCall

export const settleGoalToolCall = settleRootToolCall
