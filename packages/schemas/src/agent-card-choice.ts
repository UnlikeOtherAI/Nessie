import { z } from 'zod'

import { AgentCardKeySchema } from './agent-card-actions.js'

/**
 * A question with listed answers.
 *
 * A `select` input is a dropdown: it hides the options a person is choosing
 * between, takes two presses, and holds one value. A choice shows every
 * option, takes one or several, and — unless the agent turns it off — lets the
 * person type an answer the agent did not think of.
 *
 * Design: docs/plans/2026-10-05-finance-agent/answer-cards-and-steering.md
 */

export const AGENT_CARD_MIN_CHOICE_OPTIONS = 2
/** Past twelve it is a list to search, not a question to answer. */
export const AGENT_CARD_MAX_CHOICE_OPTIONS = 12
export const AGENT_CARD_CHOICE_VALUE_MAX_CHARS = 120
/** The person's own words for a choice that allows them. */
export const AGENT_CARD_OWN_ANSWER_MAX_CHARS = 500

export const AgentCardChoiceModeSchema = z.enum(['single', 'multiple'])
export type AgentCardChoiceMode = z.infer<typeof AgentCardChoiceModeSchema>

export const AgentCardChoiceOptionSchema = z
  .object({
    value: z.string().trim().min(1).max(AGENT_CARD_CHOICE_VALUE_MAX_CHARS),
    label: z.string().trim().min(1).max(120),
    /** One line under the label: what choosing this means. */
    description: z.string().trim().min(1).max(200).optional(),
  })
  .strict()
export type AgentCardChoiceOption = z.infer<typeof AgentCardChoiceOptionSchema>

export const AgentCardChoiceBlockSchema = z
  .object({
    type: z.literal('choice'),
    key: AgentCardKeySchema,
    /** The question, as a person would be asked it. */
    label: z.string().trim().min(1).max(200),
    mode: AgentCardChoiceModeSchema,
    options: z
      .array(AgentCardChoiceOptionSchema)
      .min(AGENT_CARD_MIN_CHOICE_OPTIONS)
      .max(AGENT_CARD_MAX_CHOICE_OPTIONS),
    /** "Type your own answer". On unless the agent turns it off. */
    allowOwnAnswer: z.boolean().optional(),
  })
  .strict()
  .superRefine((block, ctx) => {
    const seen = new Set<string>()
    for (const option of block.options) {
      if (seen.has(option.value)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Choice "${block.key}" repeats the option value "${option.value}".`,
        })
      }
      seen.add(option.value)
    }
  })
export type AgentCardChoiceBlock = z.infer<typeof AgentCardChoiceBlockSchema>

/** A multiple choice's answer: option values only, never the person's own words. */
export const AgentCardChoiceValuesSchema = z
  .array(z.string().max(AGENT_CARD_CHOICE_VALUE_MAX_CHARS))
  .max(AGENT_CARD_MAX_CHOICE_OPTIONS)

/**
 * Key → the person's own words, for a choice that allows them. Kept apart from
 * `values` so that what somebody typed is never taken for an option's value.
 */
export const AgentCardOwnAnswersSchema = z.record(
  z.string().trim().min(1).max(AGENT_CARD_OWN_ANSWER_MAX_CHARS),
)
export type AgentCardOwnAnswers = z.infer<typeof AgentCardOwnAnswersSchema>

export const choiceAllowsOwnAnswer = (block: { allowOwnAnswer?: boolean | undefined }): boolean =>
  block.allowOwnAnswer !== false

/**
 * The card's only field is one single choice, so pressing an option answers
 * the card. Decided from the card's structure alone: it is a rendering rule,
 * not a second press path, and the server never needs to know.
 */
export const findQuickAnswerChoice = <Block extends { type: string }>(
  blocks: readonly Block[],
): Extract<Block, { type: 'choice' }> | null => {
  const fields = blocks.filter(
    (block) => block.type === 'choice' || block.type === 'input' || block.type === 'secret',
  )
  if (fields.length !== 1) return null
  const only = fields[0] as Block & { mode?: unknown }
  return only.type === 'choice' && only.mode === 'single'
    ? (only as Extract<Block, { type: 'choice' }>)
    : null
}

/** A, B, C … for an option's position; a person may answer with the letter. */
export const choiceOptionLetter = (index: number): string =>
  String.fromCharCode('A'.charCodeAt(0) + index)
