import { PICK_NONE, readPick, type ChoiceAnswer, type ChoiceQuestion, type DecisionChoice } from '@deep/agent'

/**
 * The small vocabulary every Jev caller builds its questions from and reads
 * its answers with, so a question, its evidence and the threshold that makes
 * an answer count are written the same way wherever Nessie asks one. The
 * asking itself is the helper's (`jev.ts`, docs/standards/jev-decisions.md).
 */

/** A choice question: Jev returns one option and a probability for every option. */
export const choice = (instructions: string, options: Record<string, string>): ChoiceQuestion =>
  ({ instructions, options })

/**
 * The chosen option when its probability reaches `minimum`; otherwise no
 * choice. A sure `none` is returned as the id `none`, as the audit records it:
 * Nessie's questions offer it as an ordinary option a caller compares by id.
 */
export const confidentChoice = (
  answers: Record<string, ChoiceAnswer>, id: string, minimum: number,
): string | undefined => {
  const read = readPick({ answers, minimum, questionId: id })
  return read.outcome === 'sure' ? read.value ?? PICK_NONE : undefined
}

/** Every answer in the shape a decision snapshot records it (`ChannelDecisionChoice`). */
export const evaluatedChoices = (
  questions: Record<string, ChoiceQuestion>,
  answers: Record<string, ChoiceAnswer>,
  minimum: number,
): DecisionChoice[] =>
  Object.keys(questions).flatMap((questionId) => {
    const read = readPick({ answers, minimum, questionId })
    return read.outcome === 'unavailable' ? [] : read.choices
  })

/**
 * The reactions Nessie's own decisions may place without a configured policy,
 * keyed by the choice Jev returns. A channel policy brings its own list.
 */
export const DECISION_REACTIONS = {
  agree: '👍',
  celebrate: '🎉',
  thanks: '❤️',
} as const

export type DecisionReaction = keyof typeof DECISION_REACTIONS

export const reactionQuestion = (instructions: string): ChoiceQuestion => choice(instructions, {
  agree: `${DECISION_REACTIONS.agree} Agreement, a confirmation or a noted FYI.`,
  celebrate: `${DECISION_REACTIONS.celebrate} Good news or a success.`,
  thanks: `${DECISION_REACTIONS.thanks} Thanks or appreciation.`,
})

/** The reaction for a choice; an uncertain one is 👍, which is neutral and never wrong. */
export const reactionFor = (value: string | undefined): string =>
  value !== undefined && Object.hasOwn(DECISION_REACTIONS, value)
    ? DECISION_REACTIONS[value as DecisionReaction]
    : DECISION_REACTIONS.agree
