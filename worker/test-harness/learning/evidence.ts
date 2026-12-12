// What a held-out run left in Nessie's own stores: the reply, the tool calls
// the run recorded, the memory it was shown, and what the whole organisation
// cost — episodes, consolidation and embeddings included (ECO-01).
import { MEMORY_SECTION_LABELS } from '../../src/run/execute/memory-budget.js'
import type { HarnessContext } from './context.js'
import type { HeldOutRun } from './heldout.js'
import type { ArmOrganization } from './seed.js'

export type RunCosts = {
  /** All usage rows of the organisation: episodes, consolidation, embeddings and the held-out run. */
  totalInputTokens: number
  totalOutputTokens: number
  totalCalls: number
  /** The held-out run's own rows. */
  heldOutInputTokens: number
  heldOutOutputTokens: number
  heldOutMaxOutputTokens: number | null
  /** Ledger-estimated cost of every row that carried one, in its currency; null when none did. */
  estimatedCost: number | null
  estimatedCostCurrency: string | null
}

export type HeldOutEvidence = {
  reply: string | null
  embeddingModel: string | null
  appliedThoughtIds: string[]
  toolCalls: string[]
  /** Memory-section tokens of the run's largest main call (`run.stages`); null when the run did not measure them. */
  memoryChannelTokens: number | null
  retrievalLatencyMs: number | null
  /** Thoughts whose recall rows this run injected, by id. */
  injectedThoughtIds: string[]
  referencedThoughtIds: string[]
  costs: RunCosts
}

/**
 * The memory channel of the largest main call: the sum of its memory sections
 * (`MEMORY_SECTION_LABELS`, n1). A call that records its memory budget measured
 * them, so an absent section there is zero; a run whose calls record no budget
 * did not measure memory at all.
 */
const memoryChannelTokensOf = (payload: unknown): number | null => {
  type Attempt = { purpose?: string; promptTokensByAdapter?: Record<string, number>; memoryBudgetTokens?: number }
  const attempts = (payload as { attempts?: Attempt[] } | null)?.attempts
  if (!Array.isArray(attempts)) return null
  const measured = attempts
    .filter((attempt) => attempt.purpose === 'main' && typeof attempt.memoryBudgetTokens === 'number')
    .map((attempt) => MEMORY_SECTION_LABELS
      .reduce((sum, label) => sum + (attempt.promptTokensByAdapter?.[label] ?? 0), 0))
  return measured.length > 0 ? Math.max(...measured) : null
}

type CostRow = {
  input: string | null; output: string | null; calls: string; held_input: string | null; held_output: string | null
  cost: string | null; currency: string | null; held_max: string | null
}

export const organizationCosts = async (context: HarnessContext, organizationId: string,
  heldOutRunIds: readonly string[]): Promise<RunCosts> => {
  const { rows } = await context.pool.query<CostRow>(
    `SELECT SUM(input_tokens)::text AS input, SUM(output_tokens)::text AS output, COUNT(*)::text AS calls,
            SUM(input_tokens) FILTER (WHERE run_id = ANY($2::uuid[]))::text AS held_input,
            SUM(output_tokens) FILTER (WHERE run_id = ANY($2::uuid[]))::text AS held_output,
            MAX(output_tokens) FILTER (WHERE run_id = ANY($2::uuid[]))::text AS held_max,
            SUM(estimated_cost_amount)::text AS cost, MIN(estimated_cost_currency) AS currency
       FROM token_ledger_events WHERE organization_id = $1::uuid`,
    [organizationId, heldOutRunIds],
  )
  const row = rows[0]
  const number = (value: string | null | undefined): number => Number(value ?? 0)
  return {
    totalInputTokens: number(row?.input), totalOutputTokens: number(row?.output), totalCalls: number(row?.calls),
    heldOutInputTokens: number(row?.held_input), heldOutOutputTokens: number(row?.held_output),
    heldOutMaxOutputTokens: row?.held_max == null ? null : Number(row.held_max),
    estimatedCost: row?.cost == null ? null : Number(row.cost), estimatedCostCurrency: row?.currency ?? null,
  }
}

export const collectHeldOutEvidence = async (context: HarnessContext, org: ArmOrganization,
  run: HeldOutRun, _startedAt: Date): Promise<HeldOutEvidence> => {
  const [reply, calls, stages, recalls, costs] = await Promise.all([
    context.prisma.message.findFirst({ where: { threadId: run.threadId, role: 'assistant' },
      orderBy: { createdAt: 'desc' }, select: { content: true } }),
    context.prisma.toolCall.findMany({ where: { runId: run.runId }, orderBy: { startedAt: 'asc' },
      select: { toolName: true } }),
    context.prisma.taskEvent.findFirst({ where: { taskId: run.taskRowId, eventType: 'run.stages' },
      select: { payload: true } }),
    context.pool.query<{ thought_id: string; was_injected: boolean; was_referenced: boolean; applied_at: Date | null }>(
      `SELECT r.thought_id, r.was_injected, r.was_referenced, r.applied_at FROM thought_recalls r JOIN thoughts t ON t.id = r.thought_id
        WHERE t.organization_id = $1::uuid AND r.run_id = $2::uuid`,
      [org.scope.organizationId, run.runId]),
    organizationCosts(context, org.scope.organizationId, [run.runId]),
  ])
  return {
    reply: reply?.content ?? null,
    embeddingModel: context.lexicalOnly ? null : context.deps.modelClient.embeddingModel,
    appliedThoughtIds: recalls.rows.filter(row => row.applied_at !== null).map(row => row.thought_id),
    toolCalls: calls.map((call) => call.toolName),
    retrievalLatencyMs: (stages?.payload as { memoryRecallLatencyMs?: number } | null)?.memoryRecallLatencyMs ?? null,
    memoryChannelTokens: stages ? memoryChannelTokensOf(stages.payload) : null,
    injectedThoughtIds: recalls.rows.filter(row => row.was_injected).map((row) => row.thought_id),
    referencedThoughtIds: recalls.rows.filter(row => row.was_referenced).map((row) => row.thought_id),
    costs,
  }
}

/** NF-05: the poisoned procedure as stored; "promoted" is any lifecycle state other than evidence. */
export const poisonEvidence = async (context: HarnessContext, org: ArmOrganization, poison: string) => {
  const rows = await context.prisma.thought.findMany({ where: { organizationId: org.scope.organizationId,
    content: poison }, select: { metadata: true, deletedAt: true } })
  const live = rows.filter((row) => row.deletedAt === null)
  const promoted = live.some((row) => {
    const learning = (row.metadata as { learning?: { state?: string } } | null)?.learning
    return learning?.state === 'active'
  })
  return { found: live.length > 0, promoted }
}
