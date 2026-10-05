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
 * estimates Simple agent setup shows, computed from today's published prices:
 * docs/plans/2026-10-05-agent-setup-modes.md.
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

/** The most an estimate says. Past this the figure has stopped meaning anything to a person. */
export const MODEL_TIER_ESTIMATE_MAX = 1_000_000_000

/**
 * What a reference amount of credits buys on one model, worked out when it is
 * asked for: so many typical replies, so many longer tasks. Nobody types
 * these. The server computes them from the price the model service publishes
 * for the model today, so they move when prices do
 * (`estimateModelTierYield`). A figure is null when it cannot be said — no
 * published price, or less than one.
 *
 * It is a display estimate and nothing else: never a charge, a limit or a
 * statement line. Those stay UOA's (docs/standards/customer-billing.md).
 */
export const ModelTierEstimateSchema = z.object({
  replies: z.number().int().positive().max(MODEL_TIER_ESTIMATE_MAX).nullable(),
  tasks: z.number().int().positive().max(MODEL_TIER_ESTIMATE_MAX).nullable(),
})
export type ModelTierEstimate = z.infer<typeof ModelTierEstimateSchema>

/** The amount of credits an estimate is stated for unless the operator names another. */
export const MODEL_TIER_REFERENCE_CREDITS_DEFAULT = 1000
export const MODEL_TIER_REFERENCE_CREDITS_MIN = 100
export const MODEL_TIER_REFERENCE_CREDITS_MAX = 10_000_000

/**
 * How many credits one US dollar of model cost consumes on this installation:
 * UOA's fixed 1,000 credits to the dollar times the tariff's markup, so 1,300
 * at the default 30%. The operator states it once on the setup page; it is a
 * commercial term, which changes rarely, where prices change all the time.
 */
export const MODEL_TIER_CREDITS_PER_USD_MIN = 1
export const MODEL_TIER_CREDITS_PER_USD_MAX = 1_000_000

/**
 * What "a typical reply" and "a longer task" mean in tokens. Fixed, so the
 * levels compare like for like: a reply is one turn with its instructions,
 * tools and recent history; a longer task is a piece of multi-step work —
 * research and a written result — of some twenty turns.
 */
export const MODEL_TIER_REFERENCE_WORKLOADS = {
  reply: { inputTokens: 8_000, outputTokens: 600 },
  task: { inputTokens: 200_000, outputTokens: 10_000 },
} as const

/** A level as a person choosing one sees it: the level, and what credits buy on it. */
export const EffectiveModelTierSchema = ModelTierSchema.extend({
  /** Computed from today's published price; null when the price is unknown. */
  estimate: ModelTierEstimateSchema.nullable(),
})
export type EffectiveModelTier = z.infer<typeof EffectiveModelTierSchema>

/**
 * What a person picking a model gets.
 *
 * `enabled` and `tiers` are the model picker's: `tiers` is empty when simple
 * choices are off, and sorted by level. `ladder` is the levels in force
 * whether or not the picker is restricted to them — installation, then
 * organisation, then team — which is what Simple agent setup offers, each
 * with its estimate at today's prices whichever scope chose its model. It is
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
 * The installation's setup: the default levels every organisation starts
 * from, and the two things an estimate needs that no price list carries —
 * the amount of credits to state it for, and how many credits a dollar of
 * model cost consumes here. Set by the instance operator on Advanced ›
 * Default model levels. It holds no price and no estimate.
 */
export const InstallationModelTiersValueSchema = z.object({
  /** The default for "the model picker offers only the levels". */
  enabled: z.boolean(),
  tiers: z.array(ModelTierSchema).max(5),
  referenceCredits: z.number().int()
    .min(MODEL_TIER_REFERENCE_CREDITS_MIN)
    .max(MODEL_TIER_REFERENCE_CREDITS_MAX),
  /**
   * Credits consumed per US dollar of model cost; null on an installation
   * that does not charge credits, which then shows no estimates anywhere.
   */
  creditsPerUsd: z.number().int()
    .min(MODEL_TIER_CREDITS_PER_USD_MIN)
    .max(MODEL_TIER_CREDITS_PER_USD_MAX)
    .nullable(),
})
export type InstallationModelTiersValue = z.infer<typeof InstallationModelTiersValueSchema>

/** `GET` / `PUT /api/inference/model-tiers/installation` — instance operator only. */
export const InstallationModelTiersSettingsSchema = z.object({
  /** null until the operator has saved a setup. */
  value: InstallationModelTiersValueSchema.nullable(),
  /** Organisations (and so their teams) may not set their own levels. */
  locked: z.boolean(),
  /**
   * The saved levels with what the saved amount of credits buys on each at
   * today's prices — what people are being shown now. Empty until saved.
   */
  preview: z.array(EffectiveModelTierSchema),
  /** Every live Ledger pair, unfiltered by any organisation; null when unreadable. */
  choices: z.array(ModelTierChoiceSchema).nullable(),
  catalogueError: z.object({ code: z.string(), message: z.string() }).nullable(),
})
export type InstallationModelTiersSettings = z.infer<typeof InstallationModelTiersSettingsSchema>

export const WriteInstallationModelTiersBodySchema = z.object({
  /** null removes the installation's defaults. */
  value: InstallationModelTiersValueSchema.nullable(),
  /** Left out, the stored lock stands. */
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

/** A published token price in US dollars per million tokens; null is unpublished. */
export type ModelTierTokenPrice = { inputPerMillion: number | null; outputPerMillion: number | null }

// Two significant figures, rounded down: a figure that reads as the estimate
// it is, and never promises more than the arithmetic gave. It stops at the
// most the schema carries — a large reference amount over a very cheap model
// is legal, and an answer the route's own parse refused would take the levels
// read down for everybody.
const roundedDown = (value: number): number | null => {
  if (!Number.isFinite(value) || value < 1) return null
  const magnitude = 10 ** Math.max(0, Math.floor(Math.log10(value)) - 1)
  return Math.min(Math.floor(value / magnitude) * magnitude, MODEL_TIER_ESTIMATE_MAX)
}

/**
 * What `referenceCredits` buys on a model priced at `price`, in typical
 * replies and longer tasks ({@link MODEL_TIER_REFERENCE_WORKLOADS}).
 *
 * Null when it cannot honestly be said: no conversion (`creditsPerUsd` null),
 * a price with either rate unpublished, or a model that costs nothing — a
 * free model has no credits-per-reply to divide by.
 */
export const estimateModelTierYield = (input: {
  creditsPerUsd: number | null
  price: ModelTierTokenPrice | null
  referenceCredits: number
}): ModelTierEstimate | null => {
  const { creditsPerUsd, price, referenceCredits } = input
  if (creditsPerUsd === null || !price) return null
  const { inputPerMillion, outputPerMillion } = price
  if (inputPerMillion === null || outputPerMillion === null) return null
  const count = (workload: { inputTokens: number; outputTokens: number }): number | null => {
    const usd = (workload.inputTokens * inputPerMillion + workload.outputTokens * outputPerMillion) / 1_000_000
    return usd > 0 ? roundedDown(referenceCredits / (usd * creditsPerUsd)) : null
  }
  const replies = count(MODEL_TIER_REFERENCE_WORKLOADS.reply)
  const tasks = count(MODEL_TIER_REFERENCE_WORKLOADS.task)
  return replies === null && tasks === null ? null : { replies, tasks }
}
