// Advisory run targets and usage metering. Crossing a target may add prompt
// guidance; it cannot stop inference, tools, helpers or completion review.

import type { InvocationRecord } from '@nessie/runtime'

export type BudgetLimits = {
  maxIterations?: number
  maxToolCalls?: number
  maxWallclockMs?: number
  maxTokens?: number
  maxCostCents?: number
  /**
   * How long a tool call without a deadline of its own may show no sign of
   * life before it is cut off; undefined lets such a call run until it ends.
   */
  toolIdleLimitMs?: number
}

export type BudgetExhaustionReason =
  | 'cost'
  | 'iterations'
  | 'loop_detected'
  // The cumulative technical allowance shared by a root and its continuations.
  | 'root_allowance'
  // The organization/project/team `Budget` gate started refusing this run
  // mid-flight (see budget-gate.ts `createBudgetBlockedProbe`).
  | 'org_budget_blocked'
  | 'tokens'
  | 'tool_calls'
  | 'wallclock'

// Send a proportionate-effort suggestion once; reaching it never stops work.
export const WIND_DOWN_FRACTION = 0.8

// Cache reads are re-served context, not fresh work, and providers price them
// accordingly (DeepSeek ~1/10th of input, OpenAI ~1/4). Metering them at full
// input price charged runs for context they barely paid for — the 2026-08-05
// incident killed a run at a claimed 504,738 tokens whose real spend was ~37%
// of that, 360,960 of it cache reads. The weight is resolved per run from the
// org's pricing rows, falling back to this default (see run-budget.ts).
export const DEFAULT_CACHE_READ_WEIGHT = 0.25

export type SpendTotals = {
  /** Provider-reported cache reads, summed. Reported; never metered raw. */
  cacheReadTokens: number
  /** What every token budget decision meters: input + output + weighted reads. */
  effectiveTokensUsed: number
  totalCostCents: number
  /** Raw provider `usage.totalTokens`, kept for ledger/telemetry parity. */
  totalTokensUsed: number
}

export const ZERO_SPEND: SpendTotals = {
  cacheReadTokens: 0,
  effectiveTokensUsed: 0,
  totalCostCents: 0,
  totalTokensUsed: 0,
}

// One invocation's budget-metered tokens. `totalTokens` is provider-reported as
// input + cacheRead + output, so the granular fields are what allow the cache
// discount; a provider that reports only a total degrades to that number rather
// than inventing a split.
const meterInvocationTokens = (
  usage: InvocationRecord['usage'],
  cacheReadWeight: number,
): number => {
  if (usage.inputTokens === undefined && usage.outputTokens === undefined) {
    return usage.totalTokens ?? 0
  }
  return (usage.inputTokens ?? 0)
    + (usage.outputTokens ?? 0)
    + Math.round(cacheReadWeight * (usage.cacheReadTokens ?? 0))
    + (usage.cacheWriteTokens ?? 0)
}

// Only USD provider-reported cost counts: a non-USD figure cannot be summed
// into a cents cap without a rate the worker does not have.
const usdCostCents = (invocation: InvocationRecord): number => {
  const cost = invocation.providerReportedCost
  if (!cost || cost.currency.toUpperCase() !== 'USD') return 0
  return Math.round(cost.amount * 100)
}

export const meterSpend = (
  invocations: InvocationRecord[],
  cacheReadWeight: number,
): SpendTotals =>
  invocations.reduce<SpendTotals>((totals, invocation) => ({
    cacheReadTokens: totals.cacheReadTokens + (invocation.usage.cacheReadTokens ?? 0),
    effectiveTokensUsed:
      totals.effectiveTokensUsed + meterInvocationTokens(invocation.usage, cacheReadWeight),
    totalCostCents: totals.totalCostCents + usdCostCents(invocation),
    totalTokensUsed: totals.totalTokensUsed + (invocation.usage.totalTokens ?? 0),
  }), ZERO_SPEND)

export type BudgetUsage = {
  effectiveTokensUsed: number
  elapsedMs: number
  iterations: number
  toolCallsUsed: number
  totalCostCents: number
}

// Countable targets provide an early reminder without reserving or refusing work.
const windDownAt = (limit: number): number => Math.max(1, limit - 2)

const overWindDownFraction = (used: number, limit: number | undefined): boolean =>
  typeof limit === 'number' && limit > 0 && used >= limit * WIND_DOWN_FRACTION

// Checked at the start of every iteration (all prior tool wrappers settled).
// True once ANY dimension enters its wind-down band — the loop injects the
// wind-down instruction exactly once and keeps running.
export const shouldWindDown = (budget: BudgetLimits, usage: BudgetUsage): boolean =>
  overWindDownFraction(usage.elapsedMs, budget.maxWallclockMs)
  || budget.maxIterations !== undefined && usage.iterations >= windDownAt(budget.maxIterations)
  || budget.maxToolCalls !== undefined && usage.toolCallsUsed >= windDownAt(budget.maxToolCalls)
  || overWindDownFraction(usage.effectiveTokensUsed, budget.maxTokens)
  || overWindDownFraction(usage.totalCostCents, budget.maxCostCents)
