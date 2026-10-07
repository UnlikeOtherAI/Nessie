import type { InvocationRecord, ProviderMessage } from '@nessie/runtime'
import type { LoopResult } from './agentic-loop-types.js'
import type { SpendTotals, BudgetExhaustionReason } from './loop-budget.js'
import type { AgentCardSuspension, ToolApprovalSuspension } from './tool-batch.js'

/** Every exit records the same physical totals and protocol state. */
export const buildLoopResult = (state: {
  spend: SpendTotals; invocations: InvocationRecord[]; iterations: number; messages: ProviderMessage[];
  toolCallsUsed: number; toolMs: number; wallclockMs: number; woundDown: boolean;
}, exhaustedBudget: BudgetExhaustionReason | null, finalText: string, cancelled = false,
  pendingApproval: ToolApprovalSuspension | null = null, pendingInput: AgentCardSuspension | null = null,
  incompleteReason: LoopResult['incompleteReason'] = null): LoopResult => ({
  cacheReadTokens: state.spend.cacheReadTokens, effectiveTokensUsed: state.spend.effectiveTokensUsed,
  totalCostCents: state.spend.totalCostCents, totalTokensUsed: state.spend.totalTokensUsed,
  invocations: state.invocations, iterations: state.iterations, messages: state.messages,
  toolCallsUsed: state.toolCallsUsed, toolMs: state.toolMs, wallclockMs: state.wallclockMs, woundDown: state.woundDown,
  exhaustedBudget, finalText, cancelled, pendingApproval, pendingInput, incompleteReason,
})
