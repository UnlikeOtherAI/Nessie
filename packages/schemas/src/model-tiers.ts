import { z } from 'zod'

import { AgentModelOptionFieldsSchema } from './agent-model-catalog.js'

/**
 * Simple model choices: an organisation or a team names up to five
 * plain-language levels — cheapest to most capable — and maps each to one
 * Ledger model, so a person picks "Standard" instead of reading provider model
 * names.
 *
 * Presentation, not authorization. The levels decide what the agent model
 * picker offers and how a model is named to people; availability on
 * `/admin/models` stays the only authorization, and an agent already on a model
 * that is not one of the choices keeps it.
 *
 * Plan: docs/plans/2026-09-28-simple-model-choices.md. Rule:
 * docs/standards/inference-model-availability.md → "Simple model choices".
 */

/** Fixed levels, so the 1–5 cost cue stays meaningful and the default names translatable. */
export const MODEL_TIER_LEVELS = [1, 2, 3, 4, 5] as const
export type ModelTierLevel = (typeof MODEL_TIER_LEVELS)[number]

/** The one `ScopedSetting` key (organisation → team; there is no personal level). */
export const MODEL_TIERS_SETTING_KEY = 'inference.modelTiers'

export const ModelTierSchema = z.object({
  level: z.number().int().min(1).max(5),
  /** A custom name; null means the level's default (translated by the admin). */
  label: z.string().trim().min(1).max(40).nullable(),
  provider: z.string().min(1),
  model: z.string().min(1),
})
export type ModelTier = z.infer<typeof ModelTierSchema>

/**
 * The stored value. Levels and pairs are unique and an enabled value needs at
 * least one tier — checked by `findModelTiersStructureProblem` on the write,
 * not here, so each refusal carries its own code instead of a generic
 * validation error.
 */
export const ModelTiersValueSchema = z.object({
  enabled: z.boolean(),
  tiers: z.array(ModelTierSchema).max(5),
})
export type ModelTiersValue = z.infer<typeof ModelTiersValueSchema>

/** What a person picking a model gets. `tiers` is empty when disabled, and sorted by level. */
export const EffectiveModelTiersSchema = z.object({
  enabled: z.boolean(),
  tiers: z.array(ModelTierSchema),
})
export type EffectiveModelTiers = z.infer<typeof EffectiveModelTiersSchema>

/** A live Ledger pair an administrator may map a level to. */
export const ModelTierChoiceSchema = AgentModelOptionFieldsSchema
export type ModelTierChoice = z.infer<typeof ModelTierChoiceSchema>

export const ModelTierScopeSchema = z.enum(['organization', 'team'])
export type ModelTierScope = z.infer<typeof ModelTierScopeSchema>

export const ModelTiersSettingsSchema = z.object({
  scope: ModelTierScopeSchema,
  teamId: z.string().uuid().nullable(),
  /** This level's own row; value null means this level inherits. */
  own: z.object({ value: ModelTiersValueSchema.nullable(), locked: z.boolean() }),
  /** What is in force at this level and where it came from. */
  resolved: z.object({
    value: ModelTiersValueSchema.nullable(),
    setAtScope: ModelTierScopeSchema.nullable(),
    lockedAtScope: ModelTierScopeSchema.nullable(),
  }),
  /** Live Ledger pairs selectable at this scope; null when unreadable. */
  choices: z.array(ModelTierChoiceSchema).nullable(),
  catalogueError: z.object({ code: z.string(), message: z.string() }).nullable(),
})
export type ModelTiersSettings = z.infer<typeof ModelTiersSettingsSchema>

export const WriteModelTiersSettingsBodySchema = z.object({
  scope: ModelTierScopeSchema,
  teamId: z.string().uuid().optional(),
  /** null clears this level (a team then uses the organisation's choices). */
  value: ModelTiersValueSchema.nullable(),
  /** Organisation only: teams may not set their own. Ignored at a team. */
  locked: z.boolean().optional(),
})
export type WriteModelTiersSettingsBody = z.infer<typeof WriteModelTiersSettingsBodySchema>

export const MODEL_TIERS_ERROR_CODES = {
  DUPLICATE_LEVEL: 'MODEL_TIERS_DUPLICATE_LEVEL',
  DUPLICATE_MODEL: 'MODEL_TIERS_DUPLICATE_MODEL',
  EMPTY: 'MODEL_TIERS_EMPTY',
  MODEL_UNAVAILABLE: 'MODEL_TIER_MODEL_UNAVAILABLE',
} as const
export type ModelTiersErrorCode =
  (typeof MODEL_TIERS_ERROR_CODES)[keyof typeof MODEL_TIERS_ERROR_CODES]

export type ModelTiersProblem = {
  code: ModelTiersErrorCode
  /** The level the problem is on, when it is one level's. */
  level?: number
  message: string
}

/**
 * The rules a ladder obeys on its own, before any catalogue is consulted:
 * each level once, each model once, and at least one level when switched on.
 * Pure, so the admin can say the same thing before it saves that the server
 * says when it refuses.
 */
export const findModelTiersStructureProblem = (
  value: ModelTiersValue,
): ModelTiersProblem | null => {
  const levels = new Set<number>()
  const pairs = new Set<string>()
  for (const tier of value.tiers) {
    if (levels.has(tier.level)) {
      return {
        code: MODEL_TIERS_ERROR_CODES.DUPLICATE_LEVEL,
        level: tier.level,
        message: `Level ${tier.level} is set more than once.`,
      }
    }
    levels.add(tier.level)
    const pair = `${tier.provider}\u0000${tier.model}`
    if (pairs.has(pair)) {
      return {
        code: MODEL_TIERS_ERROR_CODES.DUPLICATE_MODEL,
        level: tier.level,
        message: `Level ${tier.level} uses a model another level already uses.`,
      }
    }
    pairs.add(pair)
  }
  if (value.enabled && value.tiers.length === 0) {
    return {
      code: MODEL_TIERS_ERROR_CODES.EMPTY,
      message: 'Choose a model for at least one level before switching simple model choices on.',
    }
  }
  return null
}

/** A ladder with its levels in order, which is how every reader wants it. */
export const sortModelTiers = (tiers: readonly ModelTier[]): ModelTier[] =>
  [...tiers].sort((a, b) => a.level - b.level)
