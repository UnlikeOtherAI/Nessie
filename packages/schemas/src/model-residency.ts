import { z } from 'zod'

import { AgentModelTierSchema } from './agent-model-tiers.js'
import { ModelLevelAccessMapSchema, ModelLevelAccessSchema } from './model-level-access.js'
import { ModelResidencySourceSchema } from './model-residency-source.js'
import { ModelResidencySchema, ModelTierOffersByResidencySchema } from './model-tier-plan.js'

/**
 * Admin › AI models: where a team's models run, the organisation's switch,
 * and who may choose each level.
 *
 * - The organisation picks one place (`inference.residency`, organisation
 *   row; Anywhere when nothing is chosen).
 * - Its switch, "Require these settings for every team", is the `locked`
 *   flag on that row and on the organisation's `inference.levelAccess` row,
 *   always written together.
 * - Switch off: the organisation's place is the default and each team may
 *   choose any place (`inference.residency`, team row; null means "follow the
 *   organisation"), and may make a level stricter. Switch on: team rows are
 *   kept but ignored at read time.
 *
 * Rule: docs/standards/inference-model-availability.md.
 */

export const ModelResidencyScopeSchema = z.enum(['organization', 'team'])
export type ModelResidencyScope = z.infer<typeof ModelResidencyScopeSchema>

const TierCountsSchema = z.record(AgentModelTierSchema, z.number().int().nonnegative())

/** `GET /api/v1/inference/residency?scope=&teamId=` — owners and admins of the organisation or of the team. */
export const ModelResidencySettingsSchema = z.object({
  scope: ModelResidencyScopeSchema,
  teamId: z.string().uuid().nullable(),
  organisation: z.object({
    /** The organisation's place; Anywhere when it has chosen nothing (`chosen` false). */
    value: ModelResidencySchema,
    chosen: z.boolean(),
    /** The "Require these settings for every team" switch. */
    required: z.boolean(),
    /** Each level's access as the organisation set it (every tier present; default everyone). */
    levelAccess: z.record(AgentModelTierSchema, ModelLevelAccessSchema),
  }),
  /** The team being looked at; null at organisation scope with no team. */
  team: z.object({
    /** The team's own stored place; null means it follows the organisation. Kept while the switch is on. */
    value: ModelResidencySchema.nullable(),
    /** Where the team runs now. */
    effective: ModelResidencySchema,
    source: ModelResidencySourceSchema,
    /** The team's own stored stricter values (partial). */
    levelAccess: ModelLevelAccessMapSchema,
    /** Each level's access in force for the team. */
    effectiveLevelAccess: z.record(AgentModelTierSchema, ModelLevelAccessSchema),
  }).nullable(),
  /** The tiers each place would offer; an empty list means the place cannot be chosen. */
  ladders: ModelTierOffersByResidencySchema,
  /** The providers' regional surcharge per place, in percent. */
  surchargePercent: z.record(ModelResidencySchema, z.number().int().nonnegative()),
  referenceCredits: z.number().int().positive().nullable(),
  /**
   * For the organisation's owners and admins: what turning the switch on or
   * off would move, and how many agents sit on each level, for the confirm
   * steps. Counts only, never team names. Null for a team's own admin.
   */
  impact: z.object({
    /** Teams whose own place differs from the organisation's. */
    teamsElsewhere: z.number().int().nonnegative(),
    /** Teams with at least one level stricter than the organisation. */
    teamsStricterLevels: z.number().int().nonnegative(),
    /** Teams with a stored place that would come back when the switch goes off. */
    teamsWithOwnPlace: z.number().int().nonnegative(),
    /** Agents on the organisation's models per stored tier, organisation-wide. */
    agentsOnLevel: TierCountsSchema,
  }).nullable(),
  /** Agents on the organisation's models per stored tier in the team; null with no team. */
  teamAgentsOnLevel: TierCountsSchema.nullable(),
  /** What the person asking may change. */
  canEdit: z.object({ organisation: z.boolean(), team: z.boolean() }),
})
export type ModelResidencySettings = z.infer<typeof ModelResidencySettingsSchema>

/**
 * `PUT /api/v1/inference/residency` — a place for the organisation, or a team's own
 * place (null: follow the organisation).
 */
export const WriteModelResidencyBodySchema = z.object({
  scope: ModelResidencyScopeSchema,
  teamId: z.string().uuid().optional(),
  value: ModelResidencySchema.nullable(),
})
export type WriteModelResidencyBody = z.infer<typeof WriteModelResidencyBodySchema>

/** `PUT /api/v1/inference/residency/required` — the organisation's switch; locks place and level access together. */
export const WriteModelResidencyRequiredBodySchema = z.object({ required: z.boolean() })
export type WriteModelResidencyRequiredBody = z.infer<typeof WriteModelResidencyRequiredBodySchema>

/** `PUT /api/v1/inference/level-access` — one level's access; null clears a team's own value. */
export const WriteModelLevelAccessBodySchema = z.object({
  scope: ModelResidencyScopeSchema,
  teamId: z.string().uuid().optional(),
  tier: AgentModelTierSchema,
  access: ModelLevelAccessSchema.nullable(),
})
export type WriteModelLevelAccessBody = z.infer<typeof WriteModelLevelAccessBodySchema>

export const MODEL_RESIDENCY_ERROR_CODES = {
  /** No model is set up for that place on this installation. */
  UNAVAILABLE: 'MODEL_RESIDENCY_UNAVAILABLE',
} as const
