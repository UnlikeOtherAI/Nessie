import {
  confidentChoice,
  decisionChoice,
  decisionExcerpt,
  type DecisionAnswer,
  type DecisionQuestion,
} from '@nessie/runtime'

/**
 * Jev in front of a memory being saved (docs/standards/agent-memories.md →
 * "Before a memory is saved"). Whoever proposes the memory — an agent's
 * `memory_save`, the extraction after a run — is asked nothing more: Jev reads
 * the proposed text beside the memories already held where it would go, and
 * says of each whether it already holds this, is put right by this, or is
 * about something else. Only a sure answer does anything. Doubt, a failure and
 * a run with no evaluator save as before, because a duplicate costs a line and
 * a lost wish costs the person.
 */

/** Either shape of evaluator: a run's admitted one, or a client bound to its payer. */
export type SaveCheckEvaluator = (input: {
  state: Record<string, unknown>
  questions: Record<string, DecisionQuestion>
  timeoutMs?: number
}) => Promise<Record<string, DecisionAnswer>>

export type HeldMemory = { id: string; content: string }

export type SaveCheck = {
  /** The held memory that already says all of it. */
  sameAs: string | null
  /** Held memories that no longer hold anywhere once the new one is kept. */
  replaces: string[]
  /** Held memories that surely stay beside it, however alike the wording. */
  separate: string[]
  /** Surely nothing that outlasts this reply or this moment. */
  passing: boolean
  /**
   * The person's latest message asks for or tells exactly this: `again` when
   * it shows they have said it before, `now` when it does not, null when it
   * does neither or that is unsure.
   */
  said: 'again' | 'now' | null
}

/**
 * A wrong "same" or "passing" drops what was just said, and a wrong "replaces"
 * retires something true.
 */
export const SAVE_CHECK_MINIMUM_PROBABILITY = 0.9
/** Only decides how a repeat is followed up, so the ordinary threshold does. */
const SAID_MINIMUM_PROBABILITY = 0.8

/** At most this many held memories are compared, nearest or newest first. */
export const MAX_HELD_COMPARED = 10

const SAVE_CHECK_TIMEOUT_MS = 4_000
// Jev reads ~24 KB per question with its state, and a run's evaluator carries
// the state a second time as protected context.
const STATE_BUDGET_BYTES = 9_000
const MESSAGE_CHARS = 1_000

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
  'Does `proposed` still hold after this one reply? `latest_message`, when given, is what the person wrote: '
  + 'go by what they meant, not by how `proposed` puts it.',
  {
    lasting: 'Yes: it is a fact, a way of working or a wish from now on, or they ask to have it remembered.',
    passing: 'No: they mean this one answer, this one time or this moment.',
  },
)

const SAID = decisionChoice(
  'Does `latest_message` itself ask for, or tell, what `proposed` says?',
  {
    again: 'Yes, and the message shows the person has said it before.',
    now: 'Yes, with nothing to show they have said it before.',
    no: 'No: the message is about something else, or says it is fine as it is.',
  },
)

/** An exception and another subject both leave the kept one in place, so together they decide that it stays. */
const staysBeside = (answer: DecisionAnswer | undefined): boolean =>
  (answer?.probabilities['separate'] ?? 0) + (answer?.probabilities['exception'] ?? 0) >= SAVE_CHECK_MINIMUM_PROBABILITY

/** `again` and `now` split one certainty between them, so together they decide that it was said. */
const saidIn = (answer: DecisionAnswer | undefined): SaveCheck['said'] => {
  const again = answer?.probabilities['again'] ?? 0
  const now = answer?.probabilities['now'] ?? 0
  if (again >= SAID_MINIMUM_PROBABILITY) return 'again'
  return again + now >= SAID_MINIMUM_PROBABILITY ? 'now' : null
}

/**
 * Null when nothing sure can be said: no evaluator answered, or the proposed
 * text is too long to read whole. A held memory too long to read whole is left
 * out rather than compared by its opening.
 */
export const checkMemorySave = async (
  evaluate: SaveCheckEvaluator | null | undefined,
  input: {
    proposed: string
    held: readonly HeldMemory[]
    /** What the person wrote; absent when nobody is asking. */
    latestMessage?: string | null
    /** Ask whether it outlasts this conversation; the after-run extraction has been asked already. */
    judgeLasting?: boolean
  },
): Promise<SaveCheck | null> => {
  if (!evaluate) return null
  const state: { proposed: string; held: Record<string, string>; latest_message?: string } = {
    proposed: input.proposed, held: {},
    ...(input.latestMessage ? { latest_message: decisionExcerpt(input.latestMessage, MESSAGE_CHARS) } : {}),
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
    ...(input.judgeLasting ? { lasting: LASTING } : {}),
    ...(compared.size > 0 && state.latest_message ? { said: SAID } : {}),
  }
  if (Object.keys(questions).length === 0) return null
  let answers: Record<string, DecisionAnswer>
  try {
    answers = await evaluate({ state, questions, timeoutMs: SAVE_CHECK_TIMEOUT_MS })
  } catch (error) {
    console.warn('[memory] save check unavailable, saving unchecked:', error instanceof Error ? error.name : 'unknown')
    return null
  }
  const relation = (key: string): string | undefined =>
    confidentChoice(answers, key, SAVE_CHECK_MINIMUM_PROBABILITY)
  const related = (kind: string): string[] =>
    [...compared].filter(([key]) => relation(key) === kind).map(([, id]) => id)
  const lasts = input.judgeLasting ? confidentChoice(answers, 'lasting', SAVE_CHECK_MINIMUM_PROBABILITY) : 'lasting'
  return {
    sameAs: related('same')[0] ?? null,
    // "In German, just this once" must not cost somebody their standing wish.
    replaces: lasts === 'lasting' ? related('replaces') : [],
    separate: [...compared].filter(([key]) => staysBeside(answers[key])).map(([, id]) => id),
    passing: lasts === 'passing',
    said: saidIn(answers['said']),
  }
}
