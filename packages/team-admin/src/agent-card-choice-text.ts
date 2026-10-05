import {
  choiceAllowsOwnAnswer,
  choiceOptionLetter,
  type AgentCardChoiceBlock,
} from '@nessie/schemas'

/**
 * How a choice reads as text: in the response message a person sees, and in
 * the note a later run reads beside the card. The message names options by
 * label, because that is what the person chose from; the note adds each
 * option's value in brackets, because that is what an agent acts on.
 */

const chosenValues = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : typeof value === 'string' ? [value] : []

const optionLabel = (block: AgentCardChoiceBlock, value: string): string =>
  block.options.find((option) => option.value === value)?.label ?? value

/** One line, whatever the person typed: these are joined into a single line of text. */
const quoted = (ownAnswer: string): string => `"${ownAnswer.replace(/\s+/g, ' ').trim()}"`

/** The answer in the person's terms: the chosen labels, then their own words in quotation marks. */
export const choiceAnswerWords = (
  block: AgentCardChoiceBlock,
  value: unknown,
  ownAnswer: string | undefined,
): string | null => {
  const words = [
    ...chosenValues(value).map((entry) => optionLabel(block, entry)),
    ...(ownAnswer ? [quoted(ownAnswer)] : []),
  ]
  return words.length > 0 ? words.join(', ') : null
}

/** The same answer for a later run: each label with its option value in brackets. */
export const choiceAnswerParts = (
  block: AgentCardChoiceBlock,
  value: unknown,
  ownAnswer: string | undefined,
): string | null => {
  const parts = [
    ...chosenValues(value).map((entry) => `${optionLabel(block, entry)} [${entry}]`),
    ...(ownAnswer ? [`own answer ${quoted(ownAnswer)}`] : []),
  ]
  return parts.length > 0 ? parts.join(', ') : null
}

/**
 * An unanswered choice in the note: the question and its lettered options with
 * their values, so that a person who types "B" instead of pressing can be read.
 */
export const choiceQuestionNote = (block: AgentCardChoiceBlock): string =>
  `asks "${block.label}" (${block.mode === 'single' ? 'one answer' : 'any number of answers'}): `
  + block.options
    .map((option, index) => `${choiceOptionLetter(index)}) ${option.label} [${option.value}]`)
    .join(', ')
  + (choiceAllowsOwnAnswer(block) ? '; own answer allowed' : '')
