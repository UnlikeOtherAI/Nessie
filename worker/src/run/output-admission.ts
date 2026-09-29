import type { ProviderMessage } from '@nessie/runtime'
import type { ContextPlan, ContextThresholds } from '@deep/agent'
import { estimateMessagesTokens } from './context-management.js'

/** The input/output reservation for one provider call after context assembly. */
export type OutputAdmission = {
  /** A tighter transcript target when the run envelope, not model context, is full. */
  compactionTargetTokens?: number
  projectedInputTokens: number
  requestedOutputTokens: number | undefined
  requiresCompaction: boolean
}

/**
 * The plan the admission reads: the three thresholds, and the answer's
 * reserve where the plan has one. A caller pinning only the thresholds — the
 * loop's tests, a sub-agent — reserves nothing, as before.
 */
export type AdmissionContextPlan = ContextThresholds & Partial<Pick<ContextPlan, 'outputReserveTokens'>>

export const resolveOutputAdmission = (input: {
  contextPlan: AdmissionContextPlan
  effectiveTokensUsed: number
  maxOutputTokens?: number
  maxRunTokens?: number
  messages: ProviderMessage[]
  toolSchemaTokens: number
  /** Scales the chars/4 estimate by what the provider measured; 1 until a call reports. */
  tokenRatio?: number
}): OutputAdmission => {
  const transcriptTokens = Math.round(estimateMessagesTokens(input.messages) * (input.tokenRatio ?? 1))
  const projectedInputTokens = transcriptTokens + input.toolSchemaTokens
  const remainingRunTokens = typeof input.maxRunTokens === 'number'
    ? Math.max(0, input.maxRunTokens - input.effectiveTokensUsed - projectedInputTokens)
    : undefined
  const remainingAfterToolSchemas = typeof input.maxRunTokens === 'number'
    ? Math.max(0, input.maxRunTokens - input.effectiveTokensUsed - input.toolSchemaTokens)
    : undefined
  const desiredOutputTokens = input.maxOutputTokens === undefined
    ? undefined
    : Math.min(input.maxOutputTokens, remainingRunTokens ?? input.maxOutputTokens)
  // The answer's room is the reserve the plan took out of the window first,
  // plus whatever of the transcript's budget the transcript has not used. The
  // reserve is counted here and nowhere else: `availableTokens` already
  // excludes it, so subtracting it again would charge the answer twice.
  const contextOutputTokens = (input.contextPlan.outputReserveTokens ?? 0)
    + Math.max(0, input.contextPlan.availableTokens - transcriptTokens)
  // A full tool schema can never be compacted. If it alone consumes the
  // remaining run allowance, a utility call would only spend more budget
  // before reaching the same stop. Otherwise, a zero output allowance may be
  // recoverable by folding the retained transcript even when the physical
  // context window has ample room.
  const canRecoverZeroOutputWithCompaction = desiredOutputTokens === 0
    && remainingAfterToolSchemas !== undefined
    && remainingAfterToolSchemas > 0
    && transcriptTokens > 0
  const runBudgetCompactionTarget = canRecoverZeroOutputWithCompaction
    // Leave half of the allowance after schemas for the next answer. The
    // ordinary context target can be much larger than a modest run budget.
    ? Math.min(input.contextPlan.targetTokens, Math.floor(remainingAfterToolSchemas! / 2))
    : undefined
  return {
    ...(runBudgetCompactionTarget !== undefined
      ? { compactionTargetTokens: runBudgetCompactionTarget }
      : {}),
    projectedInputTokens,
    requiresCompaction: canRecoverZeroOutputWithCompaction
      || (desiredOutputTokens !== undefined && desiredOutputTokens > contextOutputTokens),
    requestedOutputTokens: desiredOutputTokens === undefined
      ? undefined
      : Math.min(desiredOutputTokens, contextOutputTokens),
  }
}
