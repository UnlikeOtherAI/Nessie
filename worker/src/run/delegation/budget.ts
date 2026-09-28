import type { Prisma, PrismaClient } from '@prisma/client'
import { parseAgentRunLimits, resolveEffectiveRunBudget } from '../run-budget.js'
import { DEFAULT_CACHE_READ_WEIGHT } from '../loop-budget.js'

export const MAX_DELEGATION_DEPTH = 4
export const MAX_ACTIVE_DELEGATIONS = 8
export const MAX_JOB_DELEGATIONS = 32
export const MAX_COORDINATOR_RETURNS = 16

type BudgetDb = PrismaClient | Prisma.TransactionClient

/** Durable accounting is shared by named specialists, temporary workers and return turns. */
export const delegationBudgetState = async (prisma: BudgetDb, rootRunId: string) => {
  const root = await prisma.run.findUnique({
    where: { id: rootRunId },
    select: { createdAt: true, cancelRequestedAt: true, status: true, agent: { select: { runLimits: true } } },
  })
  if (!root) throw new Error('This delegated job no longer exists.')
  const first = await prisma.agentDelegation.findFirst({
    where: { rootRunId }, orderBy: { createdAt: 'asc' }, select: { rootAgentLimits: true },
  })
  const budget = resolveEffectiveRunBudget(parseAgentRunLimits(first?.rootAgentLimits ?? root.agent.runLimits))
  const [usage] = await prisma.$queryRaw<Array<{ cost: number; tokens: number; iterations: number }>>`
    SELECT
      COALESCE(SUM(CASE WHEN upper(e.provider_cost_currency) = 'USD'
        THEN e.provider_cost_amount * 100 ELSE 0 END), 0)::float8 AS cost,
      COALESCE(SUM(CASE WHEN e.input_tokens IS NULL AND e.output_tokens IS NULL
        THEN COALESCE(e.total_tokens, 0)
        ELSE COALESCE(e.input_tokens, 0) + COALESCE(e.output_tokens, 0)
          + COALESCE(e.cache_read_tokens, 0) * ${DEFAULT_CACHE_READ_WEIGHT} END), 0)::float8 AS tokens,
      COUNT(*)::float8 AS iterations
    FROM token_ledger_events e JOIN runs r ON r.id = e.run_id
    WHERE r.id = ${rootRunId}::uuid OR r.delegation_root_run_id = ${rootRunId}::uuid
  `
  const toolCalls = await prisma.toolCall.count({ where: {
    parentToolCallId: null, run: { OR: [{ id: rootRunId }, { delegationRootRunId: rootRunId }] },
  } })
  const reason = root.cancelRequestedAt || root.status === 'cancelled'
    ? 'The supervising job was cancelled.'
    : Date.now() - root.createdAt.getTime() >= budget.maxWallclockMs
      ? 'The supervising job reached its total time limit.'
      : (usage?.tokens ?? 0) >= (budget.maxTokens ?? Infinity)
        ? 'The supervising job reached its shared token limit.'
        : (usage?.cost ?? 0) >= (budget.maxCostCents ?? Infinity)
          ? 'The supervising job reached its shared cost limit.'
          : (usage?.iterations ?? 0) >= budget.maxIterations
            ? 'The supervising job reached its shared inference limit.'
            : toolCalls >= budget.maxToolCalls
              ? 'The supervising job reached its shared tool-call limit.'
              : null
  return { budget, reason }
}

export const assertDelegationBudget = async (prisma: BudgetDb, runId: string): Promise<void> => {
  const run = await prisma.run.findUnique({ where: { id: runId }, select: { delegationRootRunId: true } })
  if (!run?.delegationRootRunId) return
  const { reason } = await delegationBudgetState(prisma, run.delegationRootRunId)
  if (reason) throw new Error(reason)
}

/** Called while holding the root lock, so parallel tool calls cannot exceed fan-out. */
export const assertDelegationCapacity = async (
  tx: Prisma.TransactionClient,
  input: { depth: number; parentRunId: string; rootRunId: string; targetAgentId: string },
): Promise<void> => {
  if (input.depth > MAX_DELEGATION_DEPTH) throw new Error('This job reached its delegation depth limit.')
  const records = await tx.agentDelegation.findMany({ where: { rootRunId: input.rootRunId } })
  if (records.length >= MAX_JOB_DELEGATIONS) throw new Error('This job reached its assignment limit.')
  if (records.filter((record) => ['queued', 'working', 'awaiting_input'].includes(record.status)).length
    >= MAX_ACTIVE_DELEGATIONS) throw new Error('Wait for an active assignment to finish before delegating again.')
  let runId: string | null = input.parentRunId
  while (runId) {
    const run: { agentId: string; delegationInvocationId: string | null } | null = await tx.run.findUnique({
      where: { id: runId }, select: { agentId: true, delegationInvocationId: true },
    })
    if (!run) break
    if (run.agentId === input.targetAgentId) throw new Error('A delegation cannot call an agent already supervising this branch.')
    runId = records.find((record) => record.id === run.delegationInvocationId)?.parentRunId ?? null
  }
  const { reason } = await delegationBudgetState(tx, input.rootRunId)
  if (reason) throw new Error(reason)
}
