import { z } from 'zod'

import { AgentModelOptionFieldsSchema } from './agent-model-catalog.js'
import { AgentEffortSchema } from './lifecycle.js'
import {
  hostingRegionOf,
  ModelHostingRegionSchema,
  type ModelHostingRegion,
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

/** The six tiers, least to most capable. The order is the ladder's. */
export const AGENT_MODEL_TIERS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const
export const AgentModelTierSchema = z.enum(AGENT_MODEL_TIERS)
export type AgentModelTier = z.infer<typeof AgentModelTierSchema>

/** What an agent uses until somebody chooses otherwise. */
export const DEFAULT_AGENT_MODEL_TIER: AgentModelTier = 'medium'

/** A tier's place on the ladder, 0 for Low. */
export const modelTierRank = (tier: AgentModelTier): number => AGENT_MODEL_TIERS.indexOf(tier)

// ─── Residency ──────────────────────────────────────────────────────────────

/**
 * Where the organisation's models may run, narrowest first: the European
 * Union only; the European Union and the United States; anywhere, which adds
 * hosts in China. Each contains the one before it, so a team's choice is
 * "at most as wide as the organisation's".
 */
export const MODEL_RESIDENCIES = ['eu', 'eu_us', 'global'] as const
export const ModelResidencySchema = z.enum(MODEL_RESIDENCIES)
export type ModelResidency = z.infer<typeof ModelResidencySchema>

/** An organisation that has chosen nothing may use every host, as before residency existed. */
export const DEFAULT_MODEL_RESIDENCY: ModelResidency = 'global'

/** The one scoped-setting key (organisation → team; a team narrows, never widens). */
export const MODEL_RESIDENCY_SETTING_KEY = 'inference.residency'

/** The hosting regions each residency admits. */
export const MODEL_RESIDENCY_REGIONS: Record<ModelResidency, readonly ModelHostingRegion[]> = {
  eu: ['eu'],
  eu_us: ['eu', 'us'],
  global: ['eu', 'us', 'cn'],
}

const residencyRank = (residency: ModelResidency): number => MODEL_RESIDENCIES.indexOf(residency)

/** Whether `candidate` is no wider than `bound`. */
export const isModelResidencyWithin = (candidate: ModelResidency, bound: ModelResidency): boolean =>
  residencyRank(candidate) <= residencyRank(bound)

/** The narrower of two residencies: what a team gets from its own choice and its organisation's. */
export const narrowerModelResidency = (left: ModelResidency, right: ModelResidency): ModelResidency =>
  isModelResidencyWithin(left, right) ? left : right

/**
 * Whether a model service may be used under a residency.
 *
 * Anywhere admits every host. The two narrower residencies are a promise
 * about where work is processed, so they admit only a host Nessie can place:
 * one whose region it does not know is refused, never assumed.
 */
export const isHostAllowedForResidency = (
  residency: ModelResidency,
  serviceId: string | null | undefined,
): boolean => {
  if (residency === 'global') return true
  const region = hostingRegionOf(serviceId)
  return region !== null && MODEL_RESIDENCY_REGIONS[residency].includes(region)
}

/**
 * The residency a pre-residency list of allowed hosting regions becomes: the
 * narrowest one that still admits every region the list allowed.
 */
export const residencyForHostingRegions = (regions: Iterable<ModelHostingRegion>): ModelResidency => {
  const allowed = new Set(regions)
  if (allowed.has('cn')) return 'global'
  return allowed.has('us') ? 'eu_us' : 'eu'
}

// ─── The installation's plan ────────────────────────────────────────────────

/** One tier of one residency: the model that answers and the effort it runs at. */
export const ModelTierAssignmentSchema = z.object({
  tier: AgentModelTierSchema,
  /** The model service's id (Ledger's), never a credential or an endpoint. */
  provider: z.string().min(1),
  model: z.string().min(1),
  /** The reasoning effort a run on this tier asks the model for. */
  effort: AgentEffortSchema,
})
export type ModelTierAssignment = z.infer<typeof ModelTierAssignmentSchema>

/** A residency's tiers. A tier with no assignment is not offered there. */
export const ModelTierLadderSchema = z.array(ModelTierAssignmentSchema).max(AGENT_MODEL_TIERS.length)
export type ModelTierLadder = z.infer<typeof ModelTierLadderSchema>

export const ModelTierLaddersSchema = z.object({
  eu: ModelTierLadderSchema,
  eu_us: ModelTierLadderSchema,
  global: ModelTierLadderSchema,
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
 * Mistral's own platform is the one host in the estate that is European, so
 * it is what the two narrower residencies start on: Ministral for the
 * cheapest tier, Mistral Small 4 with and without reasoning, and Mistral
 * Large 4 at its three efforts. Mistral documents `none`/`high` for Small 4
 * and `low`/`medium`/`high` for Large 4.
 */
const MISTRAL_LADDER: ModelTierLadder = [
  { tier: 'low', provider: 'mistral', model: 'ministral-8b-2512', effort: 'none' },
  { tier: 'medium', provider: 'mistral', model: 'mistral-small-2603', effort: 'none' },
  { tier: 'high', provider: 'mistral', model: 'mistral-small-2603', effort: 'high' },
  { tier: 'xhigh', provider: 'mistral', model: 'mistral-large-4-0', effort: 'low' },
  { tier: 'max', provider: 'mistral', model: 'mistral-large-4-0', effort: 'medium' },
  { tier: 'ultra', provider: 'mistral', model: 'mistral-large-4-0', effort: 'high' },
]

/**
 * The plan in force until the instance operator saves one. Anywhere has no
 * ladder of its own, so it runs on the deployment's configured model exactly
 * as an agent with no model always has.
 */
export const BUILT_IN_MODEL_TIER_PLAN: ModelTierPlan = {
  creditsPerUsd: null,
  ladders: { eu: MISTRAL_LADDER, eu_us: MISTRAL_LADDER, global: [] },
  referenceCredits: MODEL_TIER_REFERENCE_CREDITS_DEFAULT,
}

export const MODEL_TIER_PLAN_ERROR_CODES = {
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

/**
 * `GET /api/inference/tiers` — the tiers one team's people may pick, in
 * order, under that team's residency. Empty when this installation has no
 * model for the residency. `referenceCredits` is the amount every estimate is
 * stated for, null when none carries one.
 */
export const ModelTierOffersSchema = z.object({
  residency: ModelResidencySchema,
  tiers: z.array(ModelTierOfferSchema),
  referenceCredits: z.number().int().positive().nullable(),
})
export type ModelTierOffers = z.infer<typeof ModelTierOffersSchema>

const ModelTierOffersByResidencySchema = z.object({
  eu: z.array(ModelTierOfferSchema),
  eu_us: z.array(ModelTierOfferSchema),
  global: z.array(ModelTierOfferSchema),
})

// ─── Super users › AI models ────────────────────────────────────────────────

/** A live model a tier may be assigned, with where its host stands. */
export const ModelTierPlanChoiceSchema = AgentModelOptionFieldsSchema.extend({
  /** Null for a service Nessie cannot place; such a model fits only Anywhere. */
  hostingRegion: ModelHostingRegionSchema.nullable(),
})
export type ModelTierPlanChoice = z.infer<typeof ModelTierPlanChoiceSchema>

/** `GET` / `PUT /api/inference/tier-plan` — instance operator only. */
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

// ─── Admin › AI models: an organisation's or a team's residency ─────────────

export const ModelResidencyScopeSchema = z.enum(['organization', 'team'])
export type ModelResidencyScope = z.infer<typeof ModelResidencyScopeSchema>

/** `GET` / `PUT /api/inference/residency` — owners and admins. */
export const ModelResidencySettingsSchema = z.object({
  scope: ModelResidencyScopeSchema,
  teamId: z.string().uuid().nullable(),
  /** This scope's own row; value null means it has chosen nothing. */
  own: z.object({ value: ModelResidencySchema.nullable(), locked: z.boolean() }),
  /** What applies here once the organisation's bound is taken into account. */
  effective: ModelResidencySchema,
  /**
   * At a team: the organisation's residency — the widest this team may choose
   * — and whether the organisation fixed it for every team. Null at the
   * organisation.
   */
  organisation: z.object({ value: ModelResidencySchema, locked: z.boolean() }).nullable(),
  /**
   * The tiers people would be offered under each residency. An empty list
   * means this installation has no model for that residency, so it cannot be
   * chosen.
   */
  ladders: ModelTierOffersByResidencySchema,
  referenceCredits: z.number().int().positive().nullable(),
})
export type ModelResidencySettings = z.infer<typeof ModelResidencySettingsSchema>

export const WriteModelResidencyBodySchema = z.object({
  scope: ModelResidencyScopeSchema,
  teamId: z.string().uuid().optional(),
  /** null clears this scope's choice: a team then follows its organisation. */
  value: ModelResidencySchema.nullable(),
  /** Organisation only: teams may not choose their own. Ignored at a team. */
  locked: z.boolean().optional(),
})
export type WriteModelResidencyBody = z.infer<typeof WriteModelResidencyBodySchema>

export const MODEL_RESIDENCY_ERROR_CODES = {
  /** No model is set up for that residency on this installation. */
  UNAVAILABLE: 'MODEL_RESIDENCY_UNAVAILABLE',
  /** A team asked for more than its organisation allows. */
  WIDER_THAN_ORGANISATION: 'MODEL_RESIDENCY_WIDER_THAN_ORGANISATION',
} as const

// ─── An agent's choice ──────────────────────────────────────────────────────

export const AGENT_MODEL_TIER_ERROR_CODES = {
  /** An organisation-paid model was named directly; only a tier may be chosen. */
  TIER_REQUIRED: 'AGENT_MODEL_TIER_REQUIRED',
  /** The tier is not offered under the agent's team's residency. */
  TIER_UNAVAILABLE: 'AGENT_MODEL_TIER_UNAVAILABLE',
  /** A run could not start: its team's residency has no model on this installation. */
  RESIDENCY_HAS_NO_MODEL: 'MODEL_RESIDENCY_HAS_NO_MODEL',
} as const
