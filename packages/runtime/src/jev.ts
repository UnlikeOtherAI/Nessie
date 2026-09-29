import {
  packDecisionRequests,
  runDecisionRequests,
  DEFAULT_CHECK_CONCURRENCY,
  type ChoiceAnswer,
  type ChoiceDecider,
  type ChoiceQuestion,
  type DecisionResponse,
  type DecisionUnavailableReason,
} from '@deep/agent'

import {
  DecisionInputLimitError,
  MAX_CHOICE_OPTIONS,
  MAX_QUESTION_BYTES,
  MAX_REQUEST_BYTES,
  measureDecisionRequest,
  type DecisionModelClient,
  type DecisionQuestion,
} from './decision-model.js'
import { isCreditsExhaustedError } from './inference/types.js'
import type { LedgerAttribution } from './ledger.js'

/**
 * The Jev transport: the one `ChoiceDecider` Nessie has, over the Ledger
 * evaluation client (docs/standards/jev-decisions.md). deep.agent owns the
 * framing, thresholds' reading, packing and deadline; this file owns what is
 * Nessie's — the lane, the attribution, the caps, and which errors are fatal.
 */

/**
 * Jev as one caller may reach it: the installation's client and the
 * attribution its rows are billed to. Null on an installation without a
 * Ledger route, and for a run on a personal subscription or a local model,
 * whose evidence stays in its own lane.
 */
export type JevLane = { client: DecisionModelClient; usage: LedgerAttribution } | null

/**
 * Who is asking, stamped on every request as `systemComponent`; never a
 * client default. A judge that stands in front of a generative call shares
 * that call's component (`orchestrator`, `memory-consolidation`), so the
 * ledger shows what Jev answered beside what it saved.
 */
export type JevComponent =
  | 'run-preparation'
  | 'context-compaction'
  | 'rule-checks'
  | 'run-decisions'
  | 'one-on-one-replies'
  | 'channel-decisions'
  | 'orchestrator'
  | 'memory-capture'
  | 'memory-consolidation'

/**
 * A caller whose contract has no fallback turns an `unavailable` outcome into
 * this, so the reason reaches whoever explains it (the channel policy's
 * notice). Never thrown by the helper itself.
 */
export class JevUnavailableError extends Error {
  constructor(public readonly reason: DecisionUnavailableReason) {
    super(`Jev is unavailable: ${reason}`)
    this.name = 'JevUnavailableError'
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The state as the wire takes it: an object of named facts, never a bare value. */
const stateOf = (state: unknown): Record<string, unknown> => {
  if (!isRecord(state)) throw new TypeError('A Jev state is an object of named facts.')
  return state
}

const wireQuestions = (questions: Record<string, ChoiceQuestion>): Record<string, DecisionQuestion> =>
  Object.fromEntries(Object.entries(questions).map(([id, question]) =>
    [id, { type: 'choice', instructions: question.instructions, criteria: question.options }]))

const isAbort = (error: unknown): boolean =>
  error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')

/**
 * The limits and the exact measurement need no lane, so a decider over a null
 * lane still sizes a request (a caller trims its evidence with it) and answers
 * `no_lane` without a call.
 */
export const createJevDecider = (
  lane: JevLane,
  opts: { component: JevComponent; timeoutMs?: number },
): ChoiceDecider => ({
  limits: { maxOptions: MAX_CHOICE_OPTIONS, maxQuestionBytes: MAX_QUESTION_BYTES, maxRequestBytes: MAX_REQUEST_BYTES },
  measure: (state, questions) => measureDecisionRequest(stateOf(state), wireQuestions(questions)),
  decide: async ({ state, questions, signal }) => {
    if (!lane) return { outcome: 'unavailable', reason: 'no_lane' }
    let answers
    try {
      answers = await lane.client.evaluate({
        questions: wireQuestions(questions),
        signal,
        state: stateOf(state),
        ...(opts.timeoutMs === undefined ? {} : { timeoutMs: opts.timeoutMs }),
        usage: { ...lane.usage, systemComponent: opts.component },
      })
    } catch (error) {
      // Out of credits for Jev is out of credits for the generative path a
      // caller would fall back to, so it is nobody's to swallow here.
      if (isCreditsExhaustedError(error)) throw error
      // The packer measured with the client's own serializer; a refusal after
      // that is a bug, not an outcome.
      if (error instanceof DecisionInputLimitError) throw error
      if (signal.aborted || isAbort(error)) return { outcome: 'unavailable', reason: 'timeout' }
      return { outcome: 'unavailable', reason: 'error' }
    }
    const read: Record<string, ChoiceAnswer> = {}
    for (const [id, answer] of Object.entries(answers)) {
      read[id] = { choice: answer.choice, probabilities: answer.probabilities }
    }
    return { answers: read, outcome: 'answered' }
  },
})

/**
 * Several named questions over one state, in as few requests as the caps
 * allow, read as one: every answer is there, or the whole thing is
 * `unavailable` with the first reason met. For a caller that folds a fixed set
 * of questions with ids it pins — the audit reads them back by id — where
 * `pickOne` would name its one question `pick`. A `decide` that throws (out of
 * credits) propagates.
 */
export const askAll = async (
  decider: ChoiceDecider,
  input: { state: Record<string, unknown>; questions: Record<string, ChoiceQuestion>; signal?: AbortSignal },
): Promise<DecisionResponse> => {
  const packed = packDecisionRequests(decider, input.state, Object.entries(input.questions))
  if (packed.tooLarge.length > 0) return { outcome: 'unavailable', reason: 'too_large' }
  const run = await runDecisionRequests(decider, input.state, packed.requests, {
    concurrency: DEFAULT_CHECK_CONCURRENCY,
    signal: input.signal,
  })
  const answers: Record<string, ChoiceAnswer> = {}
  for (const response of run.responses) {
    if (response.outcome === 'unavailable') return response
    Object.assign(answers, response.answers)
  }
  return { answers, outcome: 'answered' }
}
