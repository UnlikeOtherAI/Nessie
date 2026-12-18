import { z } from 'zod'

import { AgentCardKeySchema } from './agent-card-actions.js'
import { AgentCardChoiceValuesSchema, AgentCardOwnAnswersSchema } from './agent-card-choice.js'
import { AGENT_CARD_MAX_INPUT_CHARS } from './agent-card-limits.js'

/**
 * The card's entire durable payload on the assistant message. The card id is
 * an opaque pointer: the spec, mutable status, who may press, and the
 * resolution are all loaded from the authenticated, viewer-scoped presenter —
 * the same discipline `AppSetupCardSchema` follows, and for the same reason (a
 * press must be claimed by a conditional UPDATE on a row, not a JSON mutation).
 * Beside it the message keeps what every post a run makes carries, such as
 * `postedByRunId`, which tells the run its own card from one that arrived.
 */
export const AgentCardMessageMetadataSchema = z
  .object({
    agentCard: z
      .object({
        cardId: z.string().uuid(),
        schemaVersion: z.literal(1),
      })
      .strict(),
  })
export type AgentCardMessageMetadata = z.infer<typeof AgentCardMessageMetadataSchema>

/**
 * Stamped on the *response* message a press creates. Read structurally by the
 * orchestrator to wake the card's agent — never by matching content.
 */
export const AgentCardResponseMetadataSchema = z
  .object({
    agentCardResponse: z
      .object({
        cardId: z.string().uuid(),
        actionKey: AgentCardKeySchema,
        schemaVersion: z.literal(1),
      })
      .strict(),
  })
  .strict()
export type AgentCardResponseMetadata = z.infer<typeof AgentCardResponseMetadataSchema>

/**
 * Does this message record a card press? The one predicate for that question —
 * the message-edit service refuses these (a "Deny" edited into "Allow" would
 * lie beside a card that says otherwise) and the admin hides the edit
 * affordance on them, and those two must never disagree.
 *
 * Only the key's presence is structural; the metadata around it is not this
 * predicate's business, so a card response is recognised even when a future
 * key sits beside it and the strict schema above would reject the whole
 * object.
 */
export const isAgentCardResponseMessage = (metadata: unknown): boolean =>
  AgentCardResponseMetadataSchema.shape.agentCardResponse.safeParse(
    (metadata as { agentCardResponse?: unknown } | null | undefined)?.agentCardResponse,
  ).success


/**
 * What a press sends. A string is bounded by the largest any field may
 * declare; each field's own `maxLength` is enforced where the values are
 * validated against the card. A multiple choice sends its option values as an
 * array, and a choice answered in the person's own words sends them in
 * `ownAnswers`, never in `values`.
 */
export const AgentCardRespondBodySchema = z
  .object({
    actionKey: AgentCardKeySchema,
    values: z
      .record(z.union([
        z.string().max(AGENT_CARD_MAX_INPUT_CHARS),
        z.number(),
        z.boolean(),
        AgentCardChoiceValuesSchema,
      ]))
      .optional(),
    ownAnswers: AgentCardOwnAnswersSchema.optional(),
    secrets: z.record(z.string().min(1).max(8192)).optional(),
  })
  .strict()
export type AgentCardRespondBody = z.infer<typeof AgentCardRespondBodySchema>

/**
 * What a press answers, to the presser alone.
 *
 * An ordinary card is answered: it resolves and its response message exists.
 * A system-authored executor review card is only pressed: it stays `open`
 * while its change is pending, and each press answers with a confirmation
 * token minted for this presser at that moment — for an access change or a
 * workspace promotion — so the review it opens can confirm. The token lives in
 * this response and in the presser's memory, never in the card row, the
 * message, realtime, an address or a model's context; pressing again mints a
 * new one and the old one dies.
 */
export const AgentCardExecutorReviewSchema = z.union([
  z.object({ accessChangeId: z.string().uuid(), confirmationToken: z.string().min(1) }).strict(),
  z.object({ promotionId: z.string().uuid(), confirmationToken: z.string().min(1) }).strict(),
])
export type AgentCardExecutorReview = z.infer<typeof AgentCardExecutorReviewSchema>

export const AgentCardRespondResultSchema = z.discriminatedUnion('status', [
  z.object({ cardId: z.string().uuid(), status: z.literal('sent') }).strict(),
  z.object({ cardId: z.string().uuid(), status: z.literal('dismissed') }).strict(),
  z
    .object({
      cardId: z.string().uuid(),
      responseMessageId: z.string().uuid(),
      status: z.literal('resolved'),
    })
    .strict(),
  z
    .object({
      cardId: z.string().uuid(),
      executorReview: AgentCardExecutorReviewSchema,
      status: z.literal('open'),
    })
    .strict(),
])
export type AgentCardRespondResult = z.infer<typeof AgentCardRespondResultSchema>
