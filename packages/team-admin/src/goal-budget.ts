import type { Prisma, PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { GoalLimitsSchema, type GoalLimits } from '@nessie/schemas'
import { parseGoalMetadata, goalView } from './goal-policy.js'

export const DEFAULT_GOAL_LIMITS: GoalLimits = {
  maxTokens: 256000, maxCalls: 64, maxToolCalls: 256,
  maxActiveMs: 60 * 60000, maxWallMs: 7 * 86400000,
}
const Reservation = z.object({
  invocationId: z.string(), tokens: z.number().int().nonnegative(), calls: z.number().int().nonnegative(),
  toolCalls: z.number().int().nonnegative(), activeMs: z.number().int().nonnegative(),
  state: z.enum(['reserved', 'confirmed', 'unknown', 'unused']),
  orchestration: z.boolean().optional(),
}).strict()
const InferenceDenial = z.object({
  invocationId: z.string(), code: z.string(), recordedAt: z.string().datetime(),
  tokenLimit: z.number().int().positive(), tokensUsed: z.number().int().nonnegative(),
  inputTokensReserved: z.number().int().nonnegative(), outputTokensRequested: z.number().int().positive(),
  minimumOutputTokensReserved: z.literal(1), completionTokensReserved: z.number().int().nonnegative(),
  inputCannotFit: z.boolean(),
}).strict()
export type RootInferenceDenial = z.infer<typeof InferenceDenial>
const Budget = z.object({
  limits: GoalLimitsSchema, createdAt: z.string().datetime(),
  reservations: z.array(Reservation),
}).strict()
export type GoalBudgetState = z.infer<typeof Budget>
export const initialGoalBudget = (limits: GoalLimits = DEFAULT_GOAL_LIMITS): GoalBudgetState => ({
  limits, createdAt: new Date().toISOString(), reservations: [],
})
/** Explicit first Goal admission keeps all prior/unknown physical-run liabilities. */
export const admitInitialGoalBudget = (prior: unknown, limits: GoalLimits = DEFAULT_GOAL_LIMITS): GoalBudgetState => {
  if (prior === null || prior === undefined) throw new GoalBudgetError('ROOT_ALLOWANCE_MISSING',
    'Initialize the existing root with authoritative usage before admitting a goal')
  const admitted = initialGoalBudget(limits)
  admitted.reservations = Budget.parse(prior).reservations
  return admitted
}
export class GoalBudgetError extends Error {
  constructor(public readonly code: string, message: string,
    public readonly inferenceDenial?: RootInferenceDenial) { super(message) }
}
type RootUsage = { tokens: number; calls: number; toolCalls: number; activeMs: number }
const lockedRoot = async (tx: Prisma.TransactionClient, rootRunId: string, initialLimits?: GoalLimits,
  initialUsage?: RootUsage) => {
  const root = await tx.run.findUniqueOrThrow({ where: { id: rootRunId } })
  if (root.goalOwnerKind && root.goalOwnerId) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`goal:${root.goalOwnerKind}:${root.goalOwnerId}`}, 0))`
  }
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`root-budget:${rootRunId}`}, 0))`
  const current = await tx.run.findUniqueOrThrow({ where: { id: rootRunId } })
  if (current.goalOwnerId !== root.goalOwnerId || current.goalOwnerKind !== root.goalOwnerKind) {
    throw new GoalBudgetError('ROOT_OWNER_CHANGED', 'Root ownership changed; retry before dispatch')
  }
  if (!root.goalOwnerKind || !root.goalOwnerId) {
    if (!current.goalBudgetState && (!initialLimits || !initialUsage)) {
      throw new GoalBudgetError('ROOT_ALLOWANCE_MISSING',
        'The existing run requires a resolved finite technical allowance')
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

/** Capture a caller-proven baseline before setup utilities/tools; never manufactures an invocation. */
export const initializeRootBudget = async (prisma: PrismaClient, input: {
  rootRunId: string; initialLimits: GoalLimits; initialUsage: RootUsage
}): Promise<void> => prisma.$transaction(async (tx) => {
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

/** Technical allowance only. UOA remains the customer-credit authority. */
export const reserveRootInference = async (prisma: PrismaClient, input: {
  rootRunId: string; invocationId: string; inputTokens: number; maxOutputTokens: number;
  toolCalls?: number; activeMs?: number; child?: boolean; initialLimits?: GoalLimits; initialUsage?: RootUsage
}): Promise<{ maxOutputTokens: number; maxActiveMs: number; reservationId: string }> =>
prisma.$transaction(async (tx) => {
  const { root, budget, owner, metadata } = await lockedRoot(tx, input.rootRunId, input.initialLimits,
    input.initialUsage)
  const previous = budget.reservations.find((r) => r.invocationId === input.invocationId)
  if (previous) throw new GoalBudgetError('GOAL_INVOCATION_REPLAY', 'A dispatched invocation cannot be spent twice')
  const state = owner && metadata ? goalView({ kind: root.goalOwnerKind as 'outcome_job' | 'ticket_work',
    id: owner.id }, owner.status, metadata).state : root.cancelRequestedAt || root.pauseRequestedAt
    || ['cancelled', 'failed'].includes(root.status) ? 'blocked' : 'active'
  if (state !== 'active') throw new GoalBudgetError('GOAL_NOT_ACTIVE', 'Goal spending is suspended')
  if (Date.now() - Date.parse(budget.createdAt) >= budget.limits.maxWallMs) {
    throw new GoalBudgetError('GOAL_WALL_LIMIT', 'The goal wall-clock allowance is exhausted')
  }
  if (budget.reservations.some((r) => r.state === 'unknown')) {
    throw new GoalBudgetError('GOAL_USAGE_UNKNOWN', 'Unknown execution usage must be reconciled before spending')
  }
  const used = budget.reservations.reduce((total, r) => ({
    tokens: total.tokens + r.tokens, calls: total.calls + r.calls,
    toolCalls: total.toolCalls + r.toolCalls, activeMs: total.activeMs + r.activeMs,
  }), { tokens: 0, calls: 0, toolCalls: 0, activeMs: 0 })
  const boundedInput = z.number().int().nonnegative().parse(input.inputTokens)
  const requestedOutput = z.number().int().positive().parse(input.maxOutputTokens)
  const completionReserve = input.child ? Math.min(4096, Math.floor(budget.limits.maxTokens / 10)) : 0
  const callReserve = input.child ? 1 : 0
  const timeReserve = input.child ? Math.min(60000, Math.floor(budget.limits.maxActiveMs / 10)) : 0
  const boundedOutput = Math.min(requestedOutput,
    budget.limits.maxTokens - used.tokens - boundedInput - completionReserve)
  const boundedTime = Math.min(z.number().int().positive().parse(input.activeMs ?? 60000),
    budget.limits.maxActiveMs - used.activeMs - timeReserve)
  const refusal = (code: string) => new GoalBudgetError(code,
    'The shared goal execution allowance cannot admit the next model request', {
      invocationId: input.invocationId, code, recordedAt: new Date().toISOString(),
      tokenLimit: budget.limits.maxTokens, tokensUsed: used.tokens,
      inputTokensReserved: boundedInput, outputTokensRequested: requestedOutput,
      minimumOutputTokensReserved: 1, completionTokensReserved: completionReserve,
      inputCannotFit: used.tokens + boundedInput + 1 + completionReserve > budget.limits.maxTokens,
    })
  if (boundedOutput <= 0 || boundedTime <= 0 || used.calls + 1 + callReserve > budget.limits.maxCalls) {
    const code = rootCapacityDenial(budget, Boolean(input.child), (settled) => {
      const baseline = reservationUsage(settled)
      return baseline.tokens + boundedInput + 1 + completionReserve <= budget.limits.maxTokens
        && baseline.calls + 1 + callReserve <= budget.limits.maxCalls
        && baseline.activeMs + 1 + timeReserve <= budget.limits.maxActiveMs
        && baseline.toolCalls + (input.toolCalls ?? 0) <= budget.limits.maxToolCalls
    })
    throw refusal(code)
  }
  const amount = Reservation.parse({ invocationId: input.invocationId, state: 'reserved', calls: 1,
    tokens: boundedInput + boundedOutput, toolCalls: input.toolCalls ?? 0,
    activeMs: boundedTime })
  if (amount.tokens + used.tokens + completionReserve > budget.limits.maxTokens
    || 1 + used.calls > budget.limits.maxCalls
    || amount.toolCalls + used.toolCalls > budget.limits.maxToolCalls
    || amount.activeMs + used.activeMs > budget.limits.maxActiveMs) {
    const code = rootCapacityDenial(budget, Boolean(input.child), (settled) => {
      const baseline = reservationUsage(settled)
      return baseline.tokens + boundedInput + 1 + completionReserve <= budget.limits.maxTokens
        && baseline.calls + 1 + callReserve <= budget.limits.maxCalls
        && baseline.activeMs + 1 + timeReserve <= budget.limits.maxActiveMs
        && baseline.toolCalls + amount.toolCalls <= budget.limits.maxToolCalls
    })
    throw refusal(code)
  }
  budget.reservations.push(amount)
  await tx.run.update({ where: { id: root.id }, data: { goalBudgetState: budget as Prisma.InputJsonValue } })
  return { maxOutputTokens: boundedOutput, maxActiveMs: amount.activeMs, reservationId: input.invocationId }
}).catch(async (error: unknown) => {
  if (error instanceof GoalBudgetError && error.inferenceDenial) {
    try {
      await prisma.$transaction(async tx => {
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
type RootSettlement = {
  rootRunId: string; invocationId: string; status: 'confirmed' | 'unknown' | 'unused';
  inputTokens?: number; outputTokens?: number; toolCalls?: number; activeMs?: number
}
const settleRootReservation = async (prisma: PrismaClient, input: RootSettlement,
  knownToolEffect = false): Promise<void> => prisma.$transaction(async (tx) => {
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
    if (!knownToolEffect && (actual.tokens > reservation.tokens || actual.toolCalls > reservation.toolCalls
      || actual.activeMs > reservation.activeMs)) {
      Object.assign(reservation, { state: 'unknown',
        tokens: Math.max(actual.tokens, reservation.tokens), calls: Math.max(actual.calls, reservation.calls),
        toolCalls: Math.max(actual.toolCalls, reservation.toolCalls),
        activeMs: Math.max(actual.activeMs, reservation.activeMs) })
      await tx.run.update({ where: { id: root.id }, data: { goalBudgetState: budget as Prisma.InputJsonValue } })
      return // Retain liability; refuse subsequent inference instead of treating overage as zero.
    }
    Object.assign(reservation, actual)
  } else if (input.status === 'unused') {
    Object.assign(reservation, { state: 'unused', tokens: 0, calls: 0, toolCalls: 0, activeMs: 0 })
  } else reservation.state = 'unknown'
  await tx.run.update({ where: { id: root.id }, data: { goalBudgetState: budget as Prisma.InputJsonValue } })
})

export const settleRootInference = (prisma: PrismaClient, input: RootSettlement): Promise<void> =>
  settleRootReservation(prisma, input)

/** Reserve before effects. Replay identifies a collision; only the effect ledger proves cached completion. */
export const reserveRootToolCall = async (prisma: PrismaClient, input: {
  rootRunId: string; runId: string; toolCallId: string; child?: boolean; activeMs?: number; orchestration?: boolean
}): Promise<{ maxActiveMs: number; reservationId: string; replay: boolean; orchestration: boolean }> =>
prisma.$transaction(async (tx) => {
  const { root, budget, owner, metadata } = await lockedRoot(tx, input.rootRunId)
  const invocationId = `tool:${input.runId}:${input.toolCallId}`
  if (owner && metadata ? goalView({ kind: root.goalOwnerKind as 'outcome_job' | 'ticket_work',
    id: owner.id }, owner.status,
      metadata).state !== 'active' : Boolean(root.cancelRequestedAt || root.pauseRequestedAt)
      || ['cancelled', 'failed'].includes(root.status)) {
    throw new GoalBudgetError('GOAL_NOT_ACTIVE', 'Goal tool dispatch is suspended')
  }
  if (Date.now() - Date.parse(budget.createdAt) >= budget.limits.maxWallMs) {
    throw new GoalBudgetError('GOAL_WALL_LIMIT', 'The goal wall-clock allowance is exhausted')
  }
  if (budget.reservations.some((r) => r.state === 'unknown')) {
    throw new GoalBudgetError('GOAL_USAGE_UNKNOWN', 'Unknown execution usage must be reconciled before spending')
  }
  const previous = budget.reservations.find((r) => r.invocationId === invocationId)
  if (previous) return { maxActiveMs: 0, reservationId: invocationId, replay: true,
    orchestration: Boolean(previous.orchestration) }
  const used = budget.reservations.reduce((sum, r) => sum + r.toolCalls, 0)
  if (used + (input.child ? 1 : 0) >= budget.limits.maxToolCalls) {
    const held = rootCapacityDenial(budget, Boolean(input.child), (settled) =>
      reservationUsage(settled).toolCalls + (input.child ? 1 : 0) < budget.limits.maxToolCalls) === 'GOAL_CAPACITY_HELD'
    const code = held ? 'GOAL_CAPACITY_HELD'
      : input.child && used < budget.limits.maxToolCalls ? 'GOAL_CHILD_CAPACITY' : 'GOAL_TOOL_LIMIT'
    throw new GoalBudgetError(code, 'The shared goal tool allowance is exhausted')
  }
  const orchestration = Boolean(input.orchestration)
  const activeUsed = budget.reservations.reduce((sum, r) => sum + r.activeMs, 0)
  const completionReserve = input.child ? Math.min(60000, Math.floor(budget.limits.maxActiveMs / 10)) : 0
  const activeMs = orchestration ? 0 : Math.min(z.number().int().positive().parse(input.activeMs ?? 60000),
    budget.limits.maxActiveMs - activeUsed - completionReserve)
  if (!orchestration && activeMs <= 0) {
    const code = rootCapacityDenial(budget, Boolean(input.child), (settled) =>
      reservationUsage(settled).activeMs + 1 + completionReserve <= budget.limits.maxActiveMs)
    throw new GoalBudgetError(code, 'The shared root active execution allowance is exhausted')
  }
  budget.reservations.push({ invocationId, state: 'reserved', tokens: 0, calls: 0, toolCalls: 1, activeMs,
    orchestration })
  await tx.run.update({ where: { id: root.id }, data: { goalBudgetState: budget as Prisma.InputJsonValue } })
  return { maxActiveMs: activeMs, reservationId: invocationId, replay: false, orchestration }
}).catch(async (error: unknown) => {
  await suspendGoalBudget(prisma, input.rootRunId, error)
  throw error
})

/** Authoritative tool completion uses the same reservation, never a parallel effect or time ledger. */
export const settleRootToolCall = async (prisma: PrismaClient, input: {
  rootRunId: string; runId: string; toolCallId: string; status: 'confirmed' | 'unknown' | 'unused'; activeMs?: number
}): Promise<void> => {
  const root = await prisma.run.findUniqueOrThrow({ where: { id: input.rootRunId },
    select: { goalBudgetState: true } })
  const reservation = Budget.parse(root.goalBudgetState).reservations.find((r) =>
    r.invocationId === `tool:${input.runId}:${input.toolCallId}`)
  if (!reservation) throw new GoalBudgetError('GOAL_RESERVATION_MISSING', 'The tool has no reservation')
  await settleRootReservation(prisma, { rootRunId: input.rootRunId,
    invocationId: reservation.invocationId, status: input.status, inputTokens: 0, outputTokens: 0,
    toolCalls: 1, activeMs: reservation.orchestration ? 0 : input.activeMs }, true)
}

export const goalBudgetBlocker = (raw: unknown): string | null => {
  const budget = Budget.parse(raw)
  if (budget.reservations.some((r) => r.state === 'unknown')) return 'Execution usage must be reconciled before spending'
  if (Date.now() - Date.parse(budget.createdAt) >= budget.limits.maxWallMs) {
    return 'The goal wall-clock allowance is exhausted'
  }
  const used = budget.reservations.reduce((sum, r) => ({ tokens: sum.tokens + r.tokens, calls: sum.calls + r.calls,
    tools: sum.tools + r.toolCalls, activeMs: sum.activeMs + r.activeMs }), { tokens: 0, calls: 0,
      tools: 0, activeMs: 0 })
  return used.tokens >= budget.limits.maxTokens || used.calls >= budget.limits.maxCalls
    || used.tools >= budget.limits.maxToolCalls || used.activeMs >= budget.limits.maxActiveMs
    ? 'The shared goal execution allowance is exhausted' : null
}

export const goalBudgetHasUnknownUsage = (raw: unknown): boolean =>
  Budget.parse(raw).reservations.some((reservation) => reservation.state === 'unknown')

const reservationUsage = (reservations: GoalBudgetState['reservations']) => reservations.reduce((total, row) => ({
  tokens: total.tokens + row.tokens, calls: total.calls + row.calls,
  toolCalls: total.toolCalls + row.toolCalls, activeMs: total.activeMs + row.activeMs,
}), { tokens: 0, calls: 0, toolCalls: 0, activeMs: 0 })

const rootCapacityDenial = (budget: GoalBudgetState, child: boolean,
  fitsWithoutReserved?: (settled: GoalBudgetState['reservations']) => boolean): string => {
  const settled = budget.reservations.filter((r) => r.state !== 'reserved')
  if (settled.length !== budget.reservations.length && (fitsWithoutReserved
    ? fitsWithoutReserved(settled) : !goalBudgetBlocker({ ...budget, reservations: settled }))) return 'GOAL_CAPACITY_HELD'
  if (child && !goalBudgetBlocker(budget)) return 'GOAL_CHILD_CAPACITY'
  return 'GOAL_BUDGET_EXHAUSTED'
}

const suspendGoalBudget = async (prisma: PrismaClient, rootRunId: string, error: unknown): Promise<void> => {
  if (!(error instanceof GoalBudgetError) || !['GOAL_BUDGET_EXHAUSTED', 'GOAL_USAGE_UNKNOWN',
    'GOAL_WALL_LIMIT', 'GOAL_TOOL_LIMIT'].includes(error.code)) return
  const admission = await prisma.run.findUniqueOrThrow({ where: { id: rootRunId } })
  if (!admission.goalOwnerId || !admission.goalOwnerKind) return
  await prisma.$transaction(async (tx) => {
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
