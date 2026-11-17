import { z } from 'zod'
import { AgentModelOptionSchema } from './agent-model-catalog.js'
import { ModelTierOfferSchema, AgentModelTierSchema } from './model-tier-plan.js'

export const AgentModelFundingSchema = z.object({
  /** The caller's named own model: a personal plan's, or one on their computer. */
  current: AgentModelOptionSchema.nullable(),
  /** The selected model as displayed before the catalogue is opened. */
  displayModel: AgentModelOptionSchema.nullable().optional(),
  displayTier: ModelTierOfferSchema.nullable().optional(),
  /**
   * A built-in's private choice of one of the organisation's tiers, in place
   * of a named model in `current`. Null or absent when the person has made none.
   */
  currentTier: AgentModelTierSchema.nullable().optional(),
  /** A built-in's private local choice: the approved binding a re-save keeps without asking again. */
  currentLocalBindingId: z.string().uuid().nullable().optional(),
  /** The tier the built-in's shared row runs on: what applies with no private choice. */
  sharedTier: AgentModelTierSchema.nullable().optional(),
  version: z.string().uuid().nullable(),
  canRevoke: z.boolean(),
  options: AgentModelOptionSchema.array(),
})

/** A built-in's private choice of a tier of the organisation's models. */
export const AgentModelFundingTierSelectionSchema = z.object({ modelTier: AgentModelTierSchema }).strict()

/**
 * A person's own named model: a personal plan's (`subscriptionId`) or one on
 * their computer (`localInferenceBindingId`).
 */
export const AgentModelFundingNamedSelectionSchema = z.object({
  subscriptionId: z.string().uuid().optional(),
  localInferenceBindingId: z.string().uuid().optional(),
  provider: z.string().min(1), model: z.string().min(1),
}).strict()

export const SetAgentModelFundingSchema = z.object({
  expectedVersion: z.string().uuid().nullable(),
  /**
   * null revokes the caller's choice. A tier is a built-in's private choice
   * only; a named organisation-paid pair is refused (`AGENT_MODEL_TIER_REQUIRED`).
   */
  selection: z.union([AgentModelFundingTierSelectionSchema, AgentModelFundingNamedSelectionSchema]).nullable(),
}).strict()
export type SetAgentModelFunding = z.infer<typeof SetAgentModelFundingSchema>
