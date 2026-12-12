import { z } from 'zod'

import { AgentModelOptionFieldsSchema } from './agent-model-catalog.js'
import { AGENT_MODEL_TIERS, AgentModelTierSchema, modelTierRank, type AgentModelTier } from './agent-model-tiers.js'
import { isEffortAbove } from './agent-thinking.js'
import { ModelLevelAccessSchema } from './model-level-access.js'
import { ModelResidencySourceSchema } from './model-residency-source.js'
import { AgentEffortSchema } from './lifecycle.js'
import {
  ModelHostingRegionSchema,
  regionLockOf,
} from './model-hosting-regions.js'
import {
  MODEL_TIER_CREDITS_PER_USD_MAX,
  MODEL_TIER_CREDITS_PER_USD_MIN,
  MODEL_TIER_REFERENCE_CREDITS_DEFAULT,
  MODEL_TIER_REFERENCE_CREDITS_MAX,
  MODEL_TIER_REFERENCE_CREDITS_MIN,
  ModelTierEstimateSchema,
} from './model-tiers.js'

/**
 * How the organisation-paid models are administered.
 *
 * Three decisions, each with one owner:
 *
 * - **Which model answers** is the instance operator's. Six fixed tiers, named
 *   as the big providers name reasoning effort — Low to Ultra — each mapped to
 *   one model and the effort it runs at, separately for each residency. The
 *   map is the installation's {@link ModelTierPlan}, edited on Super users ›
 *   AI models and changeable at any time.
 * - **Where models may run** is the organisation's, narrowed by a team: one of
 *   three residencies ({@link ModelResidency}).
 * - **Which tier an agent uses** is whoever may edit the agent. An agent on
 *   the organisation's models stores a tier, never a model, so a change to the
 *   plan reaches every agent on its next run.
 *
 * A person's own models — local inference and signed-in plans on their Nessie
 * Computer — are outside all three; no organisation setting chooses them.
 *
 * Rule: docs/standards/inference-model-availability.md.
 */

// ─── Tiers ──────────────────────────────────────────────────────────────────

export {
  AGENT_MODEL_TIERS,
  AgentModelTierSchema,
  DEFAULT_AGENT_MODEL_TIER,
  modelTierRank,
  type AgentModelTier,
} from './agent-model-tiers.js'

// ─── Where models run ───────────────────────────────────────────────────────

/**
 * Where a team's model requests are processed, in the order every list shows
 * them: Anywhere (each provider uses any of its regions), the United States
 * only, the European Union only. The places are alternatives, not a chain:
 * with the organisation's switch off a team may choose any of them.
 */
export const MODEL_RESIDENCIES = ['global', 'us', 'eu'] as const
export const ModelResidencySchema = z.enum(MODEL_RESIDENCIES)
export type ModelResidency = z.infer<typeof ModelResidencySchema>

/** An organisation that has chosen nothing runs Anywhere. */
export const DEFAULT_MODEL_RESIDENCY: ModelResidency = 'global'

/**
 * The one scoped-setting key (organisation → team). The organisation's row is
 * the default; its `locked` flag is the "Require these settings for every
 * team" switch, which makes every team use the organisation's place.
 */
export const MODEL_RESIDENCY_SETTING_KEY = 'inference.residency'

/**
 * The providers' surcharge for processing in one region, in percent of the
 * Anywhere price. It is theirs, passed through, not Nessie's. One constant so
 * no string or screen restates the figure.
 */
export const MODEL_RESIDENCY_SURCHARGE_PERCENT: Record<ModelResidency, number> = { global: 0, us: 10, eu: 10 }

/**
 * Whether a model service may be used in a place. Anywhere admits every
 * service. A region admits only a service that promises to process every
 * request there (`REGION_LOCKED_SERVICES`); a service whose processing
 * location is not promised is refused, never assumed.
 */
export const isHostAllowedForResidency = (
  residency: ModelResidency,
  serviceId: string | null | undefined,
): boolean => residency === 'global' || regionLockOf(serviceId) === residency

/** A stored value as a place; anything unknown is "chosen nothing". */
export const parseModelResidency = (value: unknown): ModelResidency | null => {
  const parsed = ModelResidencySchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

// ─── The installation's plan ────────────────────────────────────────────────

/** One tier of one residency: the model that answers and the effort it runs at. */
export const ModelTierAssignmentSchema = z.object({
  tier: AgentModelTierSchema,
  /** The model service's id (Ledger's), never a credential or an endpoint. */
  provider: z.string().min(1),
  model: z.string().min(1),
  /** The reasoning effort a run on this tier asks the model for: its Standard thinking. */
  effort: AgentEffortSchema,
  /**
   * Deep thinking on this tier, above `effort`; absent when Deep is not offered.
   * See `agent-thinking.ts`.
   */
  deepEffort: AgentEffortSchema.optional(),
})
export type ModelTierAssignment = z.infer<typeof ModelTierAssignmentSchema>

/** A residency's tiers. A tier with no assignment is not offered there. */
export const ModelTierLadderSchema = z.array(ModelTierAssignmentSchema).max(AGENT_MODEL_TIERS.length)
export type ModelTierLadder = z.infer<typeof ModelTierLadderSchema>

export const ModelTierLaddersSchema = z.object({
  global: ModelTierLadderSchema,
  us: ModelTierLadderSchema,
  eu: ModelTierLadderSchema,
})
export type ModelTierLadders = z.infer<typeof ModelTierLaddersSchema>

/**
 * The installation's plan: a ladder per residency, and the two things a
 * credit estimate needs that no price list carries — the amount of credits to
 * state it for, and how many credits a dollar of model cost consumes here
 * (null on an installation that does not charge credits).
 */
export const ModelTierPlanSchema = z.object({
  ladders: ModelTierLaddersSchema,
  referenceCredits: z.number().int()
    .min(MODEL_TIER_REFERENCE_CREDITS_MIN)
    .max(MODEL_TIER_REFERENCE_CREDITS_MAX),
  creditsPerUsd: z.number().int()
    .min(MODEL_TIER_CREDITS_PER_USD_MIN)
    .max(MODEL_TIER_CREDITS_PER_USD_MAX)
    .nullable(),
})
export type ModelTierPlan = z.infer<typeof ModelTierPlanSchema>

/** The one `installation_settings` key the plan is stored under. */
export const MODEL_TIER_PLAN_SETTING_KEY = 'inference.modelTierPlan'

/**
 * The plan in force until the instance operator saves one. Anywhere has no
 * ladder of its own, so it runs on the deployment's configured model exactly
 * as an agent with no model always has. The two regions have none either:
 * they need region-locked services the operator sets up, and until then they
 * cannot be chosen.
 */
export const BUILT_IN_MODEL_TIER_PLAN: ModelTierPlan = {
  creditsPerUsd: null,
  ladders: { global: [], us: [], eu: [] },
  referenceCredits: MODEL_TIER_REFERENCE_CREDITS_DEFAULT,
}

export const MODEL_TIER_PLAN_ERROR_CODES = {
  /** Deep thinking must be above the tier's Standard effort. */
  DEEP_NOT_ABOVE_STANDARD: 'MODEL_TIER_PLAN_DEEP_NOT_ABOVE_STANDARD',
  DUPLICATE_TIER: 'MODEL_TIER_PLAN_DUPLICATE_TIER',
  HOST_OUTSIDE_RESIDENCY: 'MODEL_TIER_PLAN_HOST_OUTSIDE_RESIDENCY',
  MODEL_UNAVAILABLE: 'MODEL_TIER_PLAN_MODEL_UNAVAILABLE',
} as const
export type ModelTierPlanErrorCode =
  (typeof MODEL_TIER_PLAN_ERROR_CODES)[keyof typeof MODEL_TIER_PLAN_ERROR_CODES]

export type ModelTierPlanProblem = {
  code: ModelTierPlanErrorCode
  message: string
  residency: ModelResidency
  tier: AgentModelTier
}

/**
 * The rules a plan obeys on its own, before any catalogue is consulted: a
 * tier is assigned once per residency, and a model's host must be one its
 * residency admits. Pure, so the page says before it saves what the server
 * says when it refuses.
 */
export const findModelTierPlanProblem = (plan: Pick<ModelTierPlan, 'ladders'>): ModelTierPlanProblem | null => {
  for (const residency of MODEL_RESIDENCIES) {
    const seen = new Set<AgentModelTier>()
    for (const assignment of plan.ladders[residency]) {
      if (seen.has(assignment.tier)) {
        return {
          code: MODEL_TIER_PLAN_ERROR_CODES.DUPLICATE_TIER,
          message: `The ${assignment.tier} tier is assigned more than once.`,
          residency,
          tier: assignment.tier,
        }
      }
      seen.add(assignment.tier)
      if (assignment.deepEffort !== undefined && !isEffortAbove(assignment.deepEffort, assignment.effort)) {
        return {
          code: MODEL_TIER_PLAN_ERROR_CODES.DEEP_NOT_ABOVE_STANDARD,
          message: `The ${assignment.tier} tier's Deep thinking must be above its Standard thinking.`,
          residency,
          tier: assignment.tier,
        }
      }
      if (!isHostAllowedForResidency(residency, assignment.provider)) {
        return {
          code: MODEL_TIER_PLAN_ERROR_CODES.HOST_OUTSIDE_RESIDENCY,
          message: `The ${assignment.tier} tier names a model hosted outside this residency.`,
          residency,
          tier: assignment.tier,
        }
      }
    }
  }
  return null
}

/** A ladder with its tiers in order, which is how every reader wants it. */
export const sortModelTierLadder = <Entry extends { tier: AgentModelTier }>(ladder: readonly Entry[]): Entry[] =>
  [...ladder].sort((left, right) => modelTierRank(left.tier) - modelTierRank(right.tier))

/**
 * The assignment a tier runs on. An agent keeps its tier when the operator
 * takes that tier off a ladder, so the answer is the tier itself, else the
 * nearest assigned tier below it, else the nearest above. Null only for a
 * ladder with no assignment at all.
 */
export const resolveModelTierAssignment = <Entry extends { tier: AgentModelTier }>(
  ladder: readonly Entry[],
  tier: AgentModelTier,
): Entry | null => {
  const wanted = modelTierRank(tier)
  const sorted = sortModelTierLadder(ladder)
  const below = sorted.filter((entry) => modelTierRank(entry.tier) <= wanted).at(-1)
  return below ?? sorted[0] ?? null
}

// ─── What a person choosing a tier sees ─────────────────────────────────────

/** A tier as it is offered: its assignment, the model's name, and what credits buy on it. */
export const ModelTierOfferSchema = ModelTierAssignmentSchema.extend({
  displayName: z.string().min(1),
  providerDisplayName: z.string().min(1),
  /** Computed from today's published price; null when it cannot be said. */
  estimate: ModelTierEstimateSchema.nullable(),
})
export type ModelTierOffer = z.infer<typeof ModelTierOfferSchema>

/** A tier as one person is offered it: the offer plus who may choose it and whether this person may. */
export const ModelTierCallerOfferSchema = ModelTierOfferSchema.extend({
  /** Who may choose this tier for an agent in this team (the stricter of organisation and team). */
  access: ModelLevelAccessSchema,
  /** Whether the person asking may choose it now. A `no_one` tier is never listed. */
  selectable: z.boolean(),
})
export type ModelTierCallerOffer = z.infer<typeof ModelTierCallerOfferSchema>

/**
 * `GET /api/v1/inference/tiers` — the tiers one team's people may pick, in
 * order, in that team's place, each with who may choose it. A tier set to
 * No one is left out. Empty when this installation has no model for the
 * place. `referenceCredits` is the amount every estimate is stated for, null
 * when none carries one.
 */
export const ModelTierOffersSchema = z.object({
  residency: ModelResidencySchema,
  /** Why the team runs there; see `ModelResidencySource`. */
  residencySource: ModelResidencySourceSchema,
  /** The providers' regional surcharge in this place, in percent (0 for Anywhere). */
  surchargePercent: z.number().int().nonnegative(),
  tiers: z.array(ModelTierCallerOfferSchema),
  referenceCredits: z.number().int().positive().nullable(),
})
export type ModelTierOffers = z.infer<typeof ModelTierOffersSchema>

export const ModelTierOffersByResidencySchema = z.object({
  global: z.array(ModelTierOfferSchema),
  us: z.array(ModelTierOfferSchema),
  eu: z.array(ModelTierOfferSchema),
})

// ─── Super users › AI models ────────────────────────────────────────────────

/** A live model a tier may be assigned, with where its host stands. */
export const ModelTierPlanChoiceSchema = AgentModelOptionFieldsSchema.extend({
  /** Null for a service Nessie cannot place; such a model fits only Anywhere. */
  hostingRegion: ModelHostingRegionSchema.nullable(),
})
export type ModelTierPlanChoice = z.infer<typeof ModelTierPlanChoiceSchema>

/** `GET` / `PUT /api/v1/inference/tier-plan` — instance operator only. */
export const ModelTierPlanSettingsSchema = z.object({
  /** The plan in force: the saved one, else the built-in. */
  value: ModelTierPlanSchema,
  /** False while the built-in plan is in force. */
  saved: z.boolean(),
  /** Each residency's tiers as people are offered them now, at today's prices. */
  preview: ModelTierOffersByResidencySchema,
  /**
   * The deployment's configured model, which a residency with no ladder runs
   * on when its host is admitted there. Null when none is configured.
   */
  deploymentDefault: z.object({
    provider: z.string().min(1),
    model: z.string().min(1),
    hostingRegion: ModelHostingRegionSchema.nullable(),
  }).nullable(),
  /** Every live model, unfiltered by any organisation; null when unreadable. */
  choices: z.array(ModelTierPlanChoiceSchema).nullable(),
  catalogueError: z.object({ code: z.string(), message: z.string() }).nullable(),
})
export type ModelTierPlanSettings = z.infer<typeof ModelTierPlanSettingsSchema>

export const WriteModelTierPlanBodySchema = z.object({
  /** null removes the saved plan, which puts the built-in one back in force. */
  value: ModelTierPlanSchema.nullable(),
})
export type WriteModelTierPlanBody = z.infer<typeof WriteModelTierPlanBodySchema>

// ─── An agent's choice ──────────────────────────────────────────────────────

export const AGENT_MODEL_TIER_ERROR_CODES = {
  /** An organisation-paid model was named directly; only a tier may be chosen. */
  TIER_REQUIRED: 'AGENT_MODEL_TIER_REQUIRED',
  /** The tier is not offered under the agent's team's residency. */
  TIER_UNAVAILABLE: 'AGENT_MODEL_TIER_UNAVAILABLE',
  /** A run could not start: its team's residency has no model on this installation. */
  RESIDENCY_HAS_NO_MODEL: 'MODEL_RESIDENCY_HAS_NO_MODEL',
  /** The tier is open to admins only, and the person choosing is not one. */
  TIER_ADMINS_ONLY: 'AGENT_MODEL_TIER_ADMINS_ONLY',
  /** The Thinking option is not offered on the agent's tier. */
  THINKING_UNAVAILABLE: 'AGENT_THINKING_UNAVAILABLE',
} as const
