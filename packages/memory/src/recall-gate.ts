import {
  decisionChoice,
  decisionExcerpt,
  type DecisionModelClient,
  type LedgerAttribution,
} from '@nessie/runtime'

/**
 * Jev between a recall's search and the run's prompt
 * (docs/standards/agent-memories.md → "The relevance judge"). A search ranks
 * by likeness, so it returns its five nearest memories whether or not any of
 * them is about the request: the recall benchmark found about four of five
 * are not, and a prompt nothing answers still gets five. Jev reads the request
 * with each candidate and says whether the memory bears on it. Only a sure
 * "unrelated" drops a memory the search would have loaded, and only a sure
 * "related" brings in one the search ranked below its cut. Doubt, a timeout
 * and any failure load exactly what the search ranked first, as before.
 */

/** How sure Jev must be before a memory is dropped, or one below the cut is brought in. */
export const RECALL_GATE_MINIMUM_PROBABILITY = 0.9

/** How many candidates are judged for each one a recall keeps. */
export const RECALL_GATE_DEPTH = 2

/** Recall is on the reply path, so the judge is not waited on for long. */
export const RECALL_GATE_TIMEOUT_MS = 1_500

// Jev reads at most ~24 KB per question including its state.
const RECALL_GATE_STATE_BUDGET_BYTES = 18_000
const REQUEST_CHARS = 2_000
const TURN_CHARS = 400
const TURNS_BEFORE = 4
const MEMORY_CHARS = 500

export type RecallGateTurn = { content: string; role: 'assistant' | 'user' }

export type RecallGateInput = {
  /** What the run was asked. */
  request: string
  /** The turns right before it, oldest first, so a follow-up has its referent. */
  before: readonly RecallGateTurn[]
  /** What the search found, in rank order. */
  candidates: ReadonlyArray<{ id: string; text: string }>
}

/** Jev's probability for each answer, by candidate id. A candidate it did not answer is absent. */
export type RecallJudgement = ReadonlyMap<string, { related: number; unrelated: number }>

const memoryQuestion = (index: number) => decisionChoice(
  `Does memory ${index} bear on latest_request? Read the request in the light of conversation_before_it.`,
  {
    related: 'Yes: it is about what the request is about — the same person, client, project, product, '
      + 'process or task — so someone handling the request could use it.',
    unrelated: 'No: it is about something else, or it is the same kind of fact about a different person, '
      + 'client, project or product than the one the request is about.',
  },
)

/**
 * Jev's judgement of every candidate, or null when it was not asked or did not
 * answer: no candidates, a state too long for it to read whole, a timeout or
 * a failure. The caller then keeps what the search ranked first.
 */
export const gateRecall = async (
  client: DecisionModelClient,
  input: RecallGateInput,
  usage: LedgerAttribution,
  timeoutMs: number = RECALL_GATE_TIMEOUT_MS,
): Promise<RecallJudgement | null> => {
  if (input.candidates.length === 0) return null
  const state = {
    latest_request: decisionExcerpt(input.request, REQUEST_CHARS),
    conversation_before_it: input.before.slice(-TURNS_BEFORE)
      .map((turn) => ({ role: turn.role, content: decisionExcerpt(turn.content, TURN_CHARS) })),
    memories: input.candidates
      .map((candidate, index) => ({ memory: index + 1, text: decisionExcerpt(candidate.text, MEMORY_CHARS) })),
  }
  if (Buffer.byteLength(JSON.stringify(state), 'utf8') > RECALL_GATE_STATE_BUDGET_BYTES) return null
  const questionId = (index: number): string => `memory_${index + 1}`
  let answers
  try {
    answers = await client.evaluate({
      state,
      questions: Object.fromEntries(input.candidates.map((_candidate, index) =>
        [questionId(index), memoryQuestion(index + 1)])),
      timeoutMs,
      usage,
    })
  } catch {
    // Including exhausted credits: recall then loads what the search ranked first.
    return null
  }
  const judgement = new Map<string, { related: number; unrelated: number }>()
  input.candidates.forEach((candidate, index) => {
    const answer = answers[questionId(index)]
    if (!answer) return
    judgement.set(candidate.id, {
      related: answer.probabilities.related ?? 0,
      unrelated: answer.probabilities.unrelated ?? 0,
    })
  })
  return judgement
}

/**
 * What a judged recall keeps of `ranked`, at most `limit`: every candidate Jev
 * is sure is related, wherever the search ranked it, then the rest of the
 * search's first `limit` that Jev is not sure are unrelated. Rank order holds
 * inside each group. With no judgement it is the search's first `limit`.
 */
export const selectJudgedRecall = <Candidate extends { id: string }>(
  ranked: readonly Candidate[],
  judgement: RecallJudgement | null,
  limit: number,
  minimum: number = RECALL_GATE_MINIMUM_PROBABILITY,
): Candidate[] => {
  if (!judgement) return ranked.slice(0, limit)
  const sure = (candidate: Candidate, answer: 'related' | 'unrelated'): boolean =>
    (judgement.get(candidate.id)?.[answer] ?? 0) >= minimum
  const related = ranked.filter((candidate) => sure(candidate, 'related'))
  const undecided = ranked.slice(0, limit)
    .filter((candidate) => !sure(candidate, 'related') && !sure(candidate, 'unrelated'))
  return [...related, ...undecided].slice(0, limit)
}
