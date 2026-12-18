import {
  confidentChoice,
  decisionChoice,
  type DecisionAnswer,
  type DecisionQuestion,
} from '@nessie/runtime'

/**
 * Jev in front of a memory being saved (docs/standards/agent-memories.md →
 * "Before a memory is saved"). It reads the proposed text beside the memories
 * already held where it would go and says how each relates to it. It retires
 * nothing and drops nothing alone: a repeat leaves a memory that says the
 * same, and everything else is a question for the agent, which heard the
 * conversation. Doubt, a failure and a run with no evaluator save as before.
 */

/** A client bound to its payer. */
export type SaveCheckEvaluator = (input: {
  state: Record<string, unknown>
  questions: Record<string, DecisionQuestion>
  timeoutMs?: number
}) => Promise<Record<string, DecisionAnswer>>

export type HeldMemory = { id: string; content: string }

export type SaveCheck = {
  /** The held memory that already says all of it. */
  sameAs: string | null
  /** Held memories that may no longer hold once the new one is kept. */
  replaces: string[]
  /** Held memories that surely stay beside it, however alike the wording. */
  separate: string[]
  /** The person surely means this one answer or this moment. */
  passing: boolean
  /** Their message surely shows that the answer before it went without this. */
  missed: boolean
  /** Their message surely says nothing of the wish that is to take a held one's place. */
  notTheirs: boolean
  verdict: SaveVerdict
}

/**
 * What Jev answered, ids and numbers only. It is kept beside the memory
 * (`auditSaveCheck`), so the threshold can be held against what people's real
 * saves turned out to mean.
 */
export type SaveVerdict = {
  /** Every held memory it was not sure is about something else. */
  held: Record<string, { choice: string; p: number }>
  missed?: number
  notTheirs?: number
  passing?: number
}

export const SAVE_CHECK_MINIMUM_PROBABILITY = 0.9

/** At most this many held memories are compared, nearest or newest first. */
export const MAX_HELD_COMPARED = 20

const SAVE_CHECK_TIMEOUT_MS = 4_000
// Below the 24 KB Jev reads per question with its state (`DECISION_QUESTION_MAX_BYTES`).
const STATE_BUDGET_BYTES = 16_000
/** A longer message is not asked about: its opening may not say what they meant. */
const MESSAGE_MAX_BYTES = 6_000

const bytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value), 'utf8')

const relationTo = (key: string): DecisionQuestion => decisionChoice(
  `How does \`proposed\` relate to \`held.${key}\`, a memory already kept? Compare what they mean, `
  + 'not their wording or language.',
  {
    same: 'The kept one already says all of it. Keeping both adds nothing.',
    replaces: 'It corrects, withdraws or completes the kept one everywhere it applied. Nothing the kept one '
      + 'says still holds on its own.',
    exception: 'It only covers one case, one occasion or one part of what the kept one says. The kept one still '
      + 'holds everywhere else.',
    separate: 'It is about something else, or about somebody or something else of the same sort.',
  },
)

const LASTING = decisionChoice(
  'Does `proposed` still hold after this one reply? `latest_message` is what the person wrote: '
  + 'go by what they meant, not by how `proposed` puts it.',
  {
    lasting: 'Yes: it is a fact, a way of working or a wish from now on, they ask to have it remembered, or their '
      + 'message only agrees to something they were asked, such as a bare yes.',
    passing: 'No: they mean this one answer, this one time or this moment.',
  },
)

const MISSED = decisionChoice(
  'Does `latest_message` show that the answer before it went without, or against, what `proposed` says?',
  {
    missed: 'Yes: they say so, or they ask again because the last answer did not do it.',
    no: 'No: they ask for it or tell it without a word about the last answer, say it is fine, '
      + 'or write about something else.',
  },
)

const THEIRS = decisionChoice(
  'Does what `proposed` says come from the person who wrote `latest_message`?',
  {
    theirs: 'Yes: they say it, ask for it, agree to it, or answer a question about it.',
    not_theirs: 'No: their message is only about other work and has nothing to do with what `proposed` says.',
  },
)

/** An exception and another subject both leave the kept one in place, so together they decide that it stays. */
const staysBeside = (answer: DecisionAnswer | undefined): boolean =>
  (answer?.probabilities['separate'] ?? 0) + (answer?.probabilities['exception'] ?? 0) >= SAVE_CHECK_MINIMUM_PROBABILITY

/**
 * Null when nothing can be said: no evaluator answered, or the proposed text
 * is too long to read whole. A held memory too long to read whole is left out
 * rather than compared by its opening.
 */
export const checkMemorySave = async (
  evaluate: SaveCheckEvaluator | null | undefined,
  input: {
    proposed: string
    /** Nearest, newest or named first. */
    held: readonly HeldMemory[]
    /** What the person wrote, whole; absent when nobody is asking. */
    latestMessage?: string | null
    /**
     * The proposed text is how the person wants to be answered, so whether they
     * mean it to last is asked. A fact or a method the agent found while
     * working is not judged by the request it was working on.
     */
    wish?: boolean
    /** It is to take a held one's place, so whether the person said it at all is asked too. */
    replacing?: boolean
  },
): Promise<SaveCheck | null> => {
  if (!evaluate) return null
  const message = input.latestMessage && bytes(input.latestMessage) <= MESSAGE_MAX_BYTES ? input.latestMessage : null
  const state: { proposed: string; held: Record<string, string>; latest_message?: string } = {
    proposed: input.proposed, held: {}, ...(message ? { latest_message: message } : {}),
  }
  if (bytes(state) > STATE_BUDGET_BYTES) return null
  const compared = new Map<string, string>()
  for (const memory of input.held.slice(0, MAX_HELD_COMPARED)) {
    const key = `m${compared.size + 1}`
    if (bytes({ ...state, held: { ...state.held, [key]: memory.content } }) > STATE_BUDGET_BYTES) continue
    state.held[key] = memory.content
    compared.set(key, memory.id)
  }
  const questions: Record<string, DecisionQuestion> = {
    ...Object.fromEntries([...compared.keys()].map((key) => [key, relationTo(key)])),
    ...(message && input.wish ? { lasting: LASTING } : {}),
    ...(message && input.wish && input.replacing ? { theirs: THEIRS } : {}),
    ...(message && compared.size > 0 ? { missed: MISSED } : {}),
  }
  if (Object.keys(questions).length === 0) return null
  let answers: Record<string, DecisionAnswer>
  try {
    answers = await evaluate({ state, questions, timeoutMs: SAVE_CHECK_TIMEOUT_MS })
  } catch (error) {
    console.warn('[memory] save check unavailable, saving unchecked:', error instanceof Error ? error.name : 'unknown')
    return null
  }
  const sure = (key: string): string | undefined => confidentChoice(answers, key, SAVE_CHECK_MINIMUM_PROBABILITY)
  const related = (kind: string): string[] =>
    [...compared].filter(([key]) => sure(key) === kind).map(([, id]) => id)
  const unsettled = [...compared].flatMap(([key, id]) => {
    const answer = answers[key]
    return answer && sure(key) !== 'separate'
      ? [[id, { choice: answer.choice, p: answer.probabilities[answer.choice] ?? 0 }] as const] : []
  })
  const passing = answers['lasting']?.probabilities['passing']
  const missed = answers['missed']?.probabilities['missed']
  const notTheirs = answers['theirs']?.probabilities['not_theirs']
  return {
    sameAs: related('same')[0] ?? null,
    replaces: related('replaces'),
    separate: [...compared].filter(([key]) => staysBeside(answers[key])).map(([, id]) => id),
    passing: sure('lasting') === 'passing',
    missed: sure('missed') === 'missed',
    notTheirs: sure('theirs') === 'not_theirs',
    verdict: {
      held: Object.fromEntries(unsettled),
      ...(missed === undefined ? {} : { missed }),
      ...(notTheirs === undefined ? {} : { notTheirs }),
      ...(passing === undefined ? {} : { passing }),
    },
  }
}
