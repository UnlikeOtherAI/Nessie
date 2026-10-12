import type { AgentRunNotice } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import type { BudgetExhaustionReason } from '../agentic-loop.js'

// A run that ends at a policy ceiling — its effective run budget (explicit
// `Agent.runLimits` or the deployment backstop), the loop-detection guard, or
// the organization's `Budget` — rather than because the model decided it was
// done. Classifying the raw loop reason gives the run a stable, user-facing
// outcome instead of a silent empty reply.
export type RunStopReason =
  | 'iteration_limit'
  | 'tool_call_limit'
  | 'time_limit'
  | 'token_limit'
  | 'cost_limit'
  | 'org_budget_blocked'
  | 'repeated_tool_calls'
  | 'root_allowance'

// How a run's work ended for checkpoint/metadata purposes: a hard stop reason,
// or `wound_down` — the model was told the run was ending (spec §3a) and chose
// to finish and hand over, so no system notice is posted; the checkpoint is
// still written quietly so a follow-up resumes with full state — or `paused`,
// the same handover a person asked for.
export type RunEndReason =
  | RunStopReason
  | 'wound_down'
  | 'paused'
  | 'approval_required'
  | 'card_response'
  | 'access_required'
  | 'capability_required'
  | 'kelpie_result'

export type BudgetStopStats = {
  rootInputAllowanceDenied?: boolean
  iterations: number
  toolCallsUsed: number
  /** Raw provider-reported tokens. Reported as `rawTokensUsed`, never metered. */
  totalTokensUsed: number
  /**
   * What the token budget actually metered: fresh input + output + cache reads
   * discounted by the run's cache-read weight. Absent on stop paths that never
   * metered separately (cancellation), where the raw total stands in.
   */
  effectiveTokensUsed?: number
  /** Provider-reported cache reads, summed, so the composition is visible. */
  cacheReadTokens?: number
  totalCostCents: number
  wallclockMs: number
}

// The number a token limit was judged against — never the raw total, which on a
// cache-heavy run can be several times larger than what the budget metered.
const meteredTokens = (stats: BudgetStopStats): number =>
  stats.effectiveTokensUsed ?? stats.totalTokensUsed

// How the user gets the work continued. Decided by the caller from structural
// facts (a checkpoint exists; the run is interactive; a continuation was
// enqueued) — never from message content.
export type StopContinuation =
  | { kind: 'auto'; part: number }
  | { kind: 'none' }
  | { kind: 'reply' }

const REASON_TO_STOP: Record<BudgetExhaustionReason, RunStopReason> = {
  cost: 'cost_limit',
  iterations: 'iteration_limit',
  loop_detected: 'repeated_tool_calls',
  org_budget_blocked: 'org_budget_blocked',
  root_allowance: 'root_allowance',
  tokens: 'token_limit',
  tool_calls: 'tool_call_limit',
  wallclock: 'time_limit',
}

export const classifyBudgetStop = (reason: BudgetExhaustionReason): RunStopReason =>
  REASON_TO_STOP[reason]

// Member-visible copy carries units of work only — never a currency figure.
// Local cost telemetry belongs in the TaskEvent payload and /admin/usage, not in
// a chat thread where members can read it.
export const buildBudgetStopNotice = (
  reason: BudgetExhaustionReason,
  stats: BudgetStopStats,
  hadPartialText: boolean,
  continuation: StopContinuation = { kind: 'none' },
): AgentRunNotice => ({
  version: 1, key: 'budget', partial: hadPartialText, reason: classifyBudgetStop(reason),
  iterations: stats.iterations, toolCalls: stats.toolCallsUsed,
  seconds: Math.round(stats.wallclockMs / 1000), tokens: meteredTokens(stats),
  rootInputAllowanceDenied: stats.rootInputAllowanceDenied === true,
  continuation: continuation.kind,
  ...(continuation.kind === 'auto' ? { part: continuation.part } : {}),
})

export const recordBudgetStopEvent = async (
  prisma: PrismaClient,
  taskId: string,
  reason: BudgetExhaustionReason,
  stats: BudgetStopStats,
  hadPartialText: boolean,
  checkpointId?: string | null,
): Promise<void> => {
  await prisma.taskEvent.create({
    data: {
      eventType: 'run.budget_exhausted',
      payload: {
        // `tokensUsed` is the metered number the limit was judged against;
        // `rawTokensUsed` + `cacheReadTokens` show why the two differ, so a
        // cache-heavy stop is diagnosable from the event alone.
        ...(stats.rootInputAllowanceDenied ? { rootInputAllowanceDenied: true } : {}),
        cacheReadTokens: stats.cacheReadTokens ?? 0,
        checkpointId: checkpointId ?? null,
        costCents: stats.totalCostCents,
        hadPartialText,
        iterations: stats.iterations,
        rawReason: reason,
        rawTokensUsed: stats.totalTokensUsed,
        stopReason: classifyBudgetStop(reason),
        tokensUsed: meteredTokens(stats),
        toolCallsUsed: stats.toolCallsUsed,
        wallclockMs: stats.wallclockMs,
      },
      taskId,
    },
  })
}
