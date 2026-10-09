import type { Prisma, PrismaClient } from '@prisma/client'
import { getOutcomeJobExecutionBudget } from '@nessie/team-admin'
import { findActivePricingProfile } from '@nessie/runtime'
import { parseAgentRunLimits, resolveEffectiveRunBudget } from '../run-budget.js'
import { DEFAULT_CACHE_READ_WEIGHT } from '../loop-budget.js'

export const MAX_DELEGATION_DEPTH = 4
export const MAX_ACTIVE_DELEGATIONS = 8
export const MAX_JOB_DELEGATIONS = 32
export const MAX_COORDINATOR_RETURNS = 16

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
  const canonicalTechnicalRoot = root.goalBudgetState !== null && root.goalBudgetState !== undefined
  const [usage] = canonicalTechnicalRoot
    ? await prisma.$queryRaw<Array<{ cost: number; tokens?: number; iterations?: number }>>`
      SELECT COALESCE(SUM(CASE WHEN upper(e.provider_cost_currency) = 'USD'
        THEN e.provider_cost_amount * 100 ELSE 0 END), 0)::float8 AS cost
      FROM token_ledger_events e JOIN runs r ON r.id = e.run_id
      WHERE r.id = ${rootRunId}::uuid OR r.delegation_root_run_id = ${rootRunId}::uuid
    `
    : await prisma.$queryRaw<Array<{ cost: number; tokens: number; iterations: number }>>`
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
  const toolCalls = canonicalTechnicalRoot ? 0 : await prisma.toolCall.count({ where: {
    parentToolCallId: null, run: { OR: [{ id: rootRunId }, { delegationRootRunId: rootRunId }] },
  } })
  const rootReason = root.cancelRequestedAt || root.status === 'cancelled'
    ? 'The supervising job was cancelled.'
    : options.returningResults ? null
    : !canonicalTechnicalRoot && !root.outcomeJobId && budget.maxWallclockMs !== undefined
      && Date.now() - root.createdAt.getTime() >= budget.maxWallclockMs
      ? 'The supervising job reached its total time limit.'
      : !canonicalTechnicalRoot && budget.maxTokens !== undefined && (usage?.tokens ?? 0) >= budget.maxTokens
        ? 'The supervising job reached its shared token limit.'
        : budget.maxCostCents !== undefined && (usage?.cost ?? 0) >= budget.maxCostCents
          ? 'The supervising job reached its shared cost limit.'
          : !canonicalTechnicalRoot && budget.maxIterations !== undefined
            && (usage?.iterations ?? 0) >= budget.maxIterations
            ? 'The supervising job reached its shared inference limit.'
            : !canonicalTechnicalRoot && budget.maxToolCalls !== undefined && toolCalls >= budget.maxToolCalls
              ? 'The supervising job reached its shared tool-call limit.'
              : null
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
  const approved = await getOutcomeJobExecutionBudget(prisma, root.outcomeJobId)
  const [jobUsage] = await prisma.$queryRaw<Array<{ cost: number; tokens: number }>>`
    SELECT
      COALESCE(SUM(CASE WHEN upper(e.provider_cost_currency) = 'USD'
        THEN e.provider_cost_amount * 100 ELSE 0 END), 0)::float8 AS cost,
      COALESCE(SUM(CASE WHEN e.input_tokens IS NULL AND e.output_tokens IS NULL
        THEN COALESCE(e.total_tokens, 0)
        ELSE COALESCE(e.input_tokens, 0) + COALESCE(e.output_tokens, 0)
          + COALESCE(e.cache_read_tokens, 0) * ${DEFAULT_CACHE_READ_WEIGHT} END), 0)::float8 AS tokens
    FROM token_ledger_events e JOIN runs r ON r.id = e.run_id
    WHERE r.outcome_job_id = ${root.outcomeJobId}::uuid
  `
  const jobToolCalls = await prisma.toolCall.count({ where: {
    parentToolCallId: null, run: { outcomeJobId: root.outcomeJobId },
  } })
  const jobReason = approved.maxCostCents !== undefined
    && (approved.maxCostCents === 0 ? (jobUsage?.cost ?? 0) > 0
      : (jobUsage?.cost ?? 0) >= approved.maxCostCents)
    ? 'The approved outcome job reached its total USD cost limit.'
    : approved.maxTokens !== undefined && (jobUsage?.tokens ?? 0) >= approved.maxTokens
      ? 'The approved outcome job reached its total token limit.'
      : approved.maxToolCalls !== undefined && jobToolCalls >= approved.maxToolCalls
        ? 'The approved outcome job reached its total tool-call limit.' : null
  return { budget, reason: jobReason }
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

/** A monetary cap cannot treat an unknown cloud price as zero at call admission. */
export const assertOutcomeJobInferencePrice = async (
  prisma: PrismaClient,
  input: { outcomeJobId: string | null | undefined; organizationId: string;
    local: boolean; provider: string | null; model: string | null },
): Promise<void> => {
  if (!input.outcomeJobId) return
  const job = await prisma.outcomeJob.findUnique({
    where: { id: input.outcomeJobId }, select: { status: true, approvedSetupRevisionId: true },
  })
  if (!job?.approvedSetupRevisionId || (job.status !== 'working' && job.status !== 'needs_access')) return
  const budget = await getOutcomeJobExecutionBudget(prisma, input.outcomeJobId)
  if (budget.maxCostCents === undefined || input.local) return
  if (!input.provider || !input.model) {
    throw new Error('This job has a monetary budget but the selected model route has no confirmed price.')
  }
  const pricing = await findActivePricingProfile(prisma, input.organizationId,
    input.provider, input.model)
  if (!pricing || pricing.currency !== 'USD'
    || pricing.inputPerMillion === null || pricing.outputPerMillion === null) {
    throw new Error('This model’s USD price is unknown; resolve its cost before this job uses the route.')
  }
  if (budget.maxCostCents === 0 && [pricing.inputPerMillion, pricing.outputPerMillion,
    pricing.cachedInputPerMillion, pricing.cachedOutputPerMillion,
    pricing.cacheReadPerMillion, pricing.cacheWritePerMillion].some((rate) => rate !== null && rate > 0)) {
    throw new Error('This model has a nonzero price and the job has a zero USD cost limit.')
  }
}

/** Called while holding the root lock, so parallel tool calls cannot exceed fan-out. */
export const assertDelegationCapacity = async (
  tx: Prisma.TransactionClient,
  input: { depth: number; parentRunId: string; rootRunId: string; targetAgentId: string; samePrincipal?: boolean },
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
    if (run.agentId === input.targetAgentId && !(input.samePrincipal && input.depth === 1
      && runId === input.parentRunId && !run.delegationInvocationId)) {
      throw new Error('A delegation cannot call an agent already supervising this branch.')
    }
    runId = records.find((record) => record.id === run.delegationInvocationId)?.parentRunId ?? null
  }
  const { reason } = await delegationBudgetState(tx, input.rootRunId)
  if (reason) throw new Error(reason)
}
