import type { Prisma, PrismaClient } from '@prisma/client'
import { parseAgentRunLimits, resolveEffectiveRunBudget } from '../run-budget.js'

export const MAX_DELEGATION_DEPTH = 4
export const MAX_ACTIVE_DELEGATIONS = 8

type BudgetDb = PrismaClient | Prisma.TransactionClient

/** Durable accounting is shared by named specialists, temporary workers and return turns. */
export const delegationBudgetState = async (
  prisma: BudgetDb, rootRunId: string,
  options: { returningResults?: boolean; finishingRun?: boolean } = {},
) => {
  const root = await prisma.run.findUnique({
    where: { id: rootRunId },
    select: { createdAt: true, cancelRequestedAt: true, status: true, outcomeJobId: true,
      goalBudgetState: true,
      agent: { select: { runLimits: true } } },
  })
  if (!root) throw new Error('This delegated job no longer exists.')
  const first = await prisma.agentDelegation.findFirst({
    where: { rootRunId }, orderBy: { createdAt: 'asc' }, select: { rootAgentLimits: true },
  })
  const budget = resolveEffectiveRunBudget(parseAgentRunLimits(first?.rootAgentLimits ?? root.agent.runLimits))
  const rootReason = root.cancelRequestedAt || root.status === 'cancelled'
    ? 'The supervising job was cancelled.' : null
  if (rootReason || !root.outcomeJobId) return { budget, reason: rootReason }
  const job = await prisma.outcomeJob.findUnique({
    where: { id: root.outcomeJobId }, select: { status: true, approvedSetupRevisionId: true },
  })
  if (!job || job.status === 'stopped') return { budget, reason: 'The outcome job was stopped.' }
  if (job.status === 'completed') return { budget,
    reason: options.returningResults || options.finishingRun
      ? null : 'The outcome job is complete; no new work may start.' }
  if (options.returningResults) return { budget, reason: null }
  if (!job.approvedSetupRevisionId || (job.status !== 'working' && job.status !== 'needs_access')) {
    return { budget, reason: null }
  }
  return { budget, reason: null }
}

export const assertDelegationBudget = async (prisma: BudgetDb, runId: string): Promise<void> => {
  const run = await prisma.run.findUnique({ where: { id: runId }, select: {
    delegationRootRunId: true, outcomeJobId: true, continuationOfRunId: true, status: true,
    triggerMessage: { select: { clientMessageId: true } },
  } })
  if (!run || (!run.delegationRootRunId && !run.outcomeJobId)) return
  const returningResults = Boolean(run.continuationOfRunId
    && run.triggerMessage?.clientMessageId?.startsWith('delegation-return:'))
  const { reason } = await delegationBudgetState(prisma, run.delegationRootRunId ?? runId, {
    returningResults, finishingRun: run.status === 'running',
  })
  if (reason) throw new Error(reason)
}

/** Called while holding the root lock, so parallel tool calls cannot exceed fan-out. */
export const assertDelegationCapacity = async (
  tx: Prisma.TransactionClient,
  input: { depth: number; parentRunId: string; rootRunId: string; targetAgentId: string; samePrincipal?: boolean },
): Promise<void> => {
  if (input.depth > MAX_DELEGATION_DEPTH) throw new Error('This job reached its delegation depth limit.')
  const records = await tx.agentDelegation.findMany({ where: { rootRunId: input.rootRunId } })
  if (records.filter((record) => ['queued', 'working', 'awaiting_input'].includes(record.status)).length
    >= MAX_ACTIVE_DELEGATIONS) throw new Error('Wait for an active assignment to finish before delegating again.')
  let runId: string | null = input.parentRunId
  while (runId) {
    const run: { agentId: string; delegationInvocationId: string | null } | null = await tx.run.findUnique({
      where: { id: runId }, select: { agentId: true, delegationInvocationId: true },
    })
    if (!run) break
    if (run.agentId === input.targetAgentId && !(input.samePrincipal && input.depth === 1
      && runId === input.parentRunId && !run.delegationInvocationId)) {
      throw new Error('A delegation cannot call an agent already supervising this branch.')
    }
    runId = records.find((record) => record.id === run.delegationInvocationId)?.parentRunId ?? null
  }
  const { reason } = await delegationBudgetState(tx, input.rootRunId)
  if (reason) throw new Error(reason)
}
