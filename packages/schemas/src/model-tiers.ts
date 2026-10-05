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
 * The installation's defaults, the always-resolved ladder and the credit
 * estimates Simple agent setup shows: docs/plans/2026-10-05-agent-setup-modes.md.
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

/**
 * What the installation's operator says a reference amount of credits buys on
 * one level: so many typical replies, so many longer tasks. An authored
 * expectation, never arithmetic over tokens, provider prices or money — those
 * stay UOA's and Ledger's (docs/standards/customer-billing.md). Either figure
 * may be left unsaid.
 */
export const ModelTierEstimateSchema = z.object({
  replies: z.number().int().positive().max(10_000_000).nullable(),
  tasks: z.number().int().positive().max(10_000_000).nullable(),
})
export type ModelTierEstimate = z.infer<typeof ModelTierEstimateSchema>

/** The amount of credits an estimate is stated for unless the operator names another. */
export const MODEL_TIER_REFERENCE_CREDITS_DEFAULT = 1000
export const MODEL_TIER_REFERENCE_CREDITS_MIN = 100
export const MODEL_TIER_REFERENCE_CREDITS_MAX = 10_000_000

/** A level as a person choosing one sees it: the level, and what credits buy on it. */
export const EffectiveModelTierSchema = ModelTierSchema.extend({
  /** The operator's estimate for this level's model; null when none was stated. */
  estimate: ModelTierEstimateSchema.nullable(),
})
export type EffectiveModelTier = z.infer<typeof EffectiveModelTierSchema>

/**
 * What a person picking a model gets.
 *
 * `enabled` and `tiers` are the model picker's: `tiers` is empty when simple
 * choices are off, and sorted by level. `ladder` is the levels in force
 * whether or not the picker is restricted to them — installation, then
 * organisation, then team — which is what Simple agent setup offers. It is
 * empty only when no scope has set a level. `referenceCredits` is the amount
 * every estimate on the ladder is stated for, null when the ladder carries
 * none. Both default, so an answer from before they existed still parses.
 */
export const EffectiveModelTiersSchema = z.object({
  enabled: z.boolean(),
  tiers: z.array(ModelTierSchema),
  ladder: z.array(EffectiveModelTierSchema).default([]),
  referenceCredits: z.number().int().positive().nullable().default(null),
})
export type EffectiveModelTiers = z.infer<typeof EffectiveModelTiersSchema>

/** A live Ledger pair an administrator may map a level to. */
export const ModelTierChoiceSchema = AgentModelOptionFieldsSchema
export type ModelTierChoice = z.infer<typeof ModelTierChoiceSchema>

export const ModelTierScopeSchema = z.enum(['organization', 'team'])
export type ModelTierScope = z.infer<typeof ModelTierScopeSchema>

/**
 * Where a ladder in force can come from. The installation is the cascade's
 * root — its operator's defaults for every organisation — and is written
 * through its own route, so it is a source but never a `scope` of the
 * organisation-and-team settings route.
 */
export const ModelTierSourceScopeSchema = z.enum(['installation', 'organization', 'team'])
export type ModelTierSourceScope = z.infer<typeof ModelTierSourceScopeSchema>

export const ModelTiersSettingsSchema = z.object({
  scope: ModelTierScopeSchema,
  teamId: z.string().uuid().nullable(),
  /** This level's own row; value null means this level inherits. */
  own: z.object({ value: ModelTiersValueSchema.nullable(), locked: z.boolean() }),
  /** What is in force at this level and where it came from. */
  resolved: z.object({
    value: ModelTiersValueSchema.nullable(),
    setAtScope: ModelTierSourceScopeSchema.nullable(),
    lockedAtScope: ModelTierSourceScopeSchema.nullable(),
  }),
  /**
   * What this level would use with no row of its own: the nearest level above
   * that set one. It is what "use the organisation's" or "use the
   * installation's defaults" shows before it is chosen. Null value when
   * nothing above has set a ladder; absent from an answer that predates it.
   */
  above: z.object({
    value: ModelTiersValueSchema.nullable(),
    setAtScope: ModelTierSourceScopeSchema.nullable(),
  }).default({ setAtScope: null, value: null }),
  /** Live Ledger pairs selectable at this scope; null when unreadable. */
  choices: z.array(ModelTierChoiceSchema).nullable(),
  catalogueError: z.object({ code: z.string(), message: z.string() }).nullable(),
})
export type ModelTiersSettings = z.infer<typeof ModelTiersSettingsSchema>

export const WriteModelTiersSettingsBodySchema = z.object({
  scope: ModelTierScopeSchema,
  teamId: z.string().uuid().optional(),
  /**
   * null clears this level: a team then uses the organisation's choices, and
   * an organisation the installation's defaults.
   */
  value: ModelTiersValueSchema.nullable(),
  /** Organisation only: teams may not set their own. Ignored at a team. */
  locked: z.boolean().optional(),
})
export type WriteModelTiersSettingsBody = z.infer<typeof WriteModelTiersSettingsBodySchema>

/**
 * The installation's default levels: what every organisation starts from,
 * set by the instance operator on Advanced › Default model levels.
 *
 * A level here also carries the operator's estimate of what
 * `referenceCredits` buys on it. Estimates follow the model, not the level:
 * an organisation or team that maps a level to a model the installation's
 * ladder also names shows that model's estimate, and any other model shows
 * none — only the operator knows what a model costs here.
 */
export const InstallationModelTierSchema = ModelTierSchema.extend({
  estimate: ModelTierEstimateSchema.nullable(),
})
export type InstallationModelTier = z.infer<typeof InstallationModelTierSchema>

export const InstallationModelTiersValueSchema = z.object({
  /** The default for "the model picker offers only the levels". */
  enabled: z.boolean(),
  tiers: z.array(InstallationModelTierSchema).max(5),
  referenceCredits: z.number().int()
    .min(MODEL_TIER_REFERENCE_CREDITS_MIN)
    .max(MODEL_TIER_REFERENCE_CREDITS_MAX),
})
export type InstallationModelTiersValue = z.infer<typeof InstallationModelTiersValueSchema>

/** `GET` / `PUT /api/inference/model-tiers/installation` — instance operator only. */
export const InstallationModelTiersSettingsSchema = z.object({
  /** null until the operator has saved a ladder. */
  value: InstallationModelTiersValueSchema.nullable(),
  /** Organisations (and so their teams) may not set their own levels. */
  locked: z.boolean(),
  /** Every live Ledger pair, unfiltered by any organisation; null when unreadable. */
  choices: z.array(ModelTierChoiceSchema).nullable(),
  catalogueError: z.object({ code: z.string(), message: z.string() }).nullable(),
})
export type InstallationModelTiersSettings = z.infer<typeof InstallationModelTiersSettingsSchema>

export const WriteInstallationModelTiersBodySchema = z.object({
  /** null removes the installation's defaults. */
  value: InstallationModelTiersValueSchema.nullable(),
  locked: z.boolean().optional(),
})
export type WriteInstallationModelTiersBody = z.infer<typeof WriteInstallationModelTiersBodySchema>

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
