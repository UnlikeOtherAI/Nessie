// When a run saves its work and condenses its context.
//
// The trigger measures the whole request — transcript, tool schemas and the
// instructions projected at inference — against the model's real window. After
// a main call the provider's own count of that call's input is the measure,
// plus an estimate of only what was appended since; the chars/4 estimate and
// its 0.85 margin apply to that unmeasured part alone, never to the window.
// See docs/standards/context-capacity.md.

import type { InvocationRecord, ProviderMessage } from '@nessie/runtime'
import { estimateMessagesTokens } from './context-management.js'
import { CONTEXT_ESTIMATE_SAFETY_FACTOR, type ContextPlan } from './context-window.js'

/** The save notice fires at this share of the real window, or earlier on a small one. */
export const SAVE_NOTICE_WINDOW_SHARE = 0.9
/** Room the save turn itself needs below the answer room. */
export const SAVE_TURN_ROOM_TOKENS = 6_000
/** Less room than this left and the save turn runs inside the condensed context instead. */
export const COMPACT_FIRST_ROOM_TOKENS = 4_000

/** min(90% of the real window, window − answer room − save room). */
export const saveNoticeTokens = (plan: Pick<ContextPlan, 'windowTokens' | 'answerReserveTokens'>): number =>
  Math.min(Math.floor(plan.windowTokens * SAVE_NOTICE_WINDOW_SHARE),
    plan.windowTokens - plan.answerReserveTokens - SAVE_TURN_ROOM_TOKENS)

/** The request is already too full for a save turn before condensing. */
export const mustCondenseFirst = (plan: Pick<ContextPlan, 'windowTokens'>, measured: number): boolean =>
  measured > plan.windowTokens - COMPACT_FIRST_ROOM_TOKENS

/**
 * The input a provider reported for its call: uncached, cache-read and
 * cache-written tokens together. Every connector reports `inputTokens`
 * exclusive of the cached parts, so the three never overlap.
 */
export const reportedInputTokens = (invocations: readonly InvocationRecord[]): number | null => {
  for (let index = invocations.length - 1; index >= 0; index -= 1) {
    const usage = invocations[index]!.usage
    if (usage?.inputTokens === undefined && usage?.cacheReadTokens === undefined
      && usage?.cacheWriteTokens === undefined) continue
    return (usage.inputTokens ?? 0) + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0)
  }
  return null
}

/** The provider's count for the last main call, and the estimate of that same request. */
export type RequestMeasurement = { reportedTokens: number; estimatedTokens: number }

/** The chars/4 estimate of a whole request; schemas and projected instructions included. */
export const estimateRequestTokens = (messages: ProviderMessage[], schemaTokens: number,
  reservedInstructionTokens: number): number =>
  estimateMessagesTokens(messages) + schemaTokens + reservedInstructionTokens

/**
 * The measured request. The first call, and the first after a condensation,
 * has no provider count: its estimate is divided by 0.85. Later calls take
 * the provider's count of the previous call and add the estimate of what was
 * appended since, divided by 0.85. Schemas are inside the provider's count,
 * so only a change in them is added, never the whole set again.
 */
export const measureRequestTokens = (input: {
  last: RequestMeasurement | null
  messages: ProviderMessage[]
  schemaTokens: number
  reservedInstructionTokens: number
}): number => {
  const estimated = estimateRequestTokens(input.messages, input.schemaTokens, input.reservedInstructionTokens)
  if (!input.last) return Math.ceil(estimated / CONTEXT_ESTIMATE_SAFETY_FACTOR)
  return input.last.reportedTokens
    + Math.ceil(Math.max(0, estimated - input.last.estimatedTokens) / CONTEXT_ESTIMATE_SAFETY_FACTOR)
}
