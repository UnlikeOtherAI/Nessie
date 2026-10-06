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
}).strict()
const Budget = z.object({
  limits: GoalLimitsSchema, createdAt: z.string().datetime(),
  reservations: z.array(Reservation),
}).strict()
export type GoalBudgetState = z.infer<typeof Budget>
export const initialGoalBudget = (limits: GoalLimits = DEFAULT_GOAL_LIMITS): GoalBudgetState => ({
  limits, createdAt: new Date().toISOString(), reservations: [],
})
export class GoalBudgetError extends Error {
  constructor(public readonly code: string, message: string) { super(message) }
}
const lockedRoot = async (tx: Prisma.TransactionClient, rootRunId: string) => {
  // Stop/amend/dispatch and admission use the same owner lock, before the root.
  const root = await tx.run.findUniqueOrThrow({ where: { id: rootRunId } })
  if (!root.goalOwnerKind || !root.goalOwnerId) throw new GoalBudgetError('GOAL_ROOT_MISSING', 'Goal root is missing')
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`goal:${root.goalOwnerKind}:${root.goalOwnerId}`}, 0))`
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`goal-budget:${rootRunId}`}, 0))`
  const current = await tx.run.findUniqueOrThrow({ where: { id: rootRunId } })
  const owner = root.goalOwnerKind === 'outcome_job'
    ? await tx.outcomeJob.findUniqueOrThrow({ where: { id: root.goalOwnerId } })
    : await tx.agentTicketWork.findUniqueOrThrow({ where: { id: root.goalOwnerId } })
  const metadata = parseGoalMetadata(owner.goalMetadata)
  if (!metadata) throw new GoalBudgetError('GOAL_ROOT_MISSING', 'Goal budget owner is missing')
  return { root: current, budget: Budget.parse(current.goalBudgetState), owner, metadata }
}

/** Technical allowance only. UOA remains the customer-credit authority. */
export const reserveGoalInference = async (prisma: PrismaClient, input: {
  rootRunId: string; invocationId: string; inputTokens: number; maxOutputTokens: number;
  toolCalls?: number; activeMs?: number
}): Promise<{ maxOutputTokens: number; reservationId: string }> => prisma.$transaction(async (tx) => {
  const { root, budget, owner, metadata } = await lockedRoot(tx, input.rootRunId)
  const previous = budget.reservations.find((r) => r.invocationId === input.invocationId)
  if (previous) throw new GoalBudgetError('GOAL_INVOCATION_REPLAY', 'A dispatched invocation cannot be spent twice')
  const state = goalView({ kind: root.goalOwnerKind as 'outcome_job' | 'ticket_work', id: owner.id }, owner.status, metadata).state
  if (state !== 'active') throw new GoalBudgetError('GOAL_NOT_ACTIVE', 'Goal spending is suspended')
  if (Date.now() - Date.parse(budget.createdAt) >= budget.limits.maxWallMs) {
    throw new GoalBudgetError('GOAL_WALL_LIMIT', 'The goal wall-clock allowance is exhausted')
  }
  if (budget.reservations.some((r) => r.state === 'unknown')) {
    throw new GoalBudgetError('GOAL_USAGE_UNKNOWN', 'Unknown provider usage must be reconciled before spending')
  }
  const used = budget.reservations.reduce((total, r) => ({
    tokens: total.tokens + r.tokens, calls: total.calls + r.calls,
    toolCalls: total.toolCalls + r.toolCalls, activeMs: total.activeMs + r.activeMs,
  }), { tokens: 0, calls: 0, toolCalls: 0, activeMs: 0 })
  const amount = Reservation.parse({ invocationId: input.invocationId, state: 'reserved', calls: 1,
    tokens: input.inputTokens + input.maxOutputTokens, toolCalls: input.toolCalls ?? 0,
    activeMs: input.activeMs ?? 60000 })
  if (amount.tokens + used.tokens > budget.limits.maxTokens || 1 + used.calls > budget.limits.maxCalls
    || amount.toolCalls + used.toolCalls > budget.limits.maxToolCalls
    || amount.activeMs + used.activeMs > budget.limits.maxActiveMs) {
    throw new GoalBudgetError('GOAL_BUDGET_EXHAUSTED', 'The shared goal execution allowance is exhausted')
  }
  budget.reservations.push(amount)
  await tx.run.update({ where: { id: root.id }, data: { goalBudgetState: budget as Prisma.InputJsonValue } })
  return { maxOutputTokens: input.maxOutputTokens, reservationId: input.invocationId }
})

/** Unknown outcomes retain their full liability. Only confirmed non-dispatch releases it. */
export const settleGoalInference = async (prisma: PrismaClient, input: {
  rootRunId: string; invocationId: string; status: 'confirmed' | 'unknown' | 'unused';
  inputTokens?: number; outputTokens?: number; toolCalls?: number; activeMs?: number
}): Promise<void> => prisma.$transaction(async (tx) => {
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
    if (actual.tokens > reservation.tokens || actual.toolCalls > reservation.toolCalls
      || actual.activeMs > reservation.activeMs) {
      reservation.state = 'unknown'
      await tx.run.update({ where: { id: root.id }, data: { goalBudgetState: budget as Prisma.InputJsonValue } })
      return // Retain liability; refuse subsequent inference instead of treating overage as zero.
    }
    Object.assign(reservation, actual)
  } else if (input.status === 'unused') {
    Object.assign(reservation, { state: 'unused', tokens: 0, calls: 0, toolCalls: 0, activeMs: 0 })
  } else reservation.state = 'unknown'
  await tx.run.update({ where: { id: root.id }, data: { goalBudgetState: budget as Prisma.InputJsonValue } })
})
