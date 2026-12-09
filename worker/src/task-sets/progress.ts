import { createHash } from 'node:crypto'
import type { InferenceResult } from '@nessie/runtime'

import { TaskSetBlocked } from './state.js'

/*
 * One item has no step count, output ceiling or total time
 * (docs/standards/task-sets.md → "Execution contract"). An answer cut off at
 * the model's output capacity is continued, and the item is blocked only when
 * its steps stop changing anything.
 */

/** Steps in a row that added nothing new before the item is blocked. */
export const TASK_SET_STALLED_STEPS = 3

export const TASK_SET_CONTINUE_INSTRUCTION = 'Your answer was cut off at the output limit. Continue it from the exact '
  + 'character where it stopped. Do not repeat anything, add a preamble or call a tool.'
export const TASK_SET_RESTATE_INSTRUCTION = 'Your response reached the output limit before it said anything complete. '
  + 'Answer this item now, or make one complete tool call.'

/** A journaled step is a model response when it carries tool calls; a tool's own result is a string. */
const isResponse = (receipt: unknown): receipt is InferenceResult =>
  typeof receipt === 'object' && receipt !== null && Array.isArray((receipt as InferenceResult).toolCalls)

/** The text a cut-off response adds to the answer; a cut-off tool call is incomplete and adds none. */
export const taskSetCutOffText = (response: InferenceResult): string =>
  response.toolCalls.length === 0 ? response.outputText : ''

/** The answer the journal's cut-off responses have written so far. */
export const taskSetAnswerSoFar = (receipts: unknown[]): string => receipts
  .filter(isResponse)
  .filter((response) => response.finishReason === 'length')
  .map(taskSetCutOffText)
  .join('')

/** The journal's last step, when it is a response that finished the item. */
export const taskSetFinalResponse = (receipts: unknown[]): InferenceResult | null => {
  const last = receipts.at(-1)
  return isResponse(last) && last.toolCalls.length === 0 && typeof last.outputText === 'string'
    && last.finishReason !== 'length' && last.finishReason !== 'error'
    && `${taskSetAnswerSoFar(receipts)}${last.outputText}`.trim() ? last : null
}

/**
 * Told what each model step added — a call with its result, or more of the
 * answer. A step that adds nothing already seen changed nothing.
 */
export const createTaskSetStallGuard = (): ((added: string[]) => void) => {
  const seen = new Set<string>()
  let stalled = 0
  return (added) => {
    const fresh = added.map((value) => createHash('sha256').update(value).digest('hex'))
      .filter((digest) => !seen.has(digest))
    for (const digest of fresh) seen.add(digest)
    stalled = fresh.length > 0 ? 0 : stalled + 1
    if (stalled >= TASK_SET_STALLED_STEPS) throw new TaskSetBlocked('processor_no_progress')
  }
}
