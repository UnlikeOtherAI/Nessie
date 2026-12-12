import type { PrismaClient } from '@prisma/client'
import {
  MODEL_RESIDENCY_SURCHARGE_PERCENT,
  isHostAllowedForResidency,
  mayChooseLevel,
  resolveModelTierAssignment,
  thinkingEffort,
  type AgentEffort,
  type AgentModelTier,
  type ModelLevelAccess,
  type ModelResidency,
  type ModelTierLadder,
  type ModelTierOffer,
  type ModelTierOffers,
  type ResolvedModelLevelAccess,
  type StoredAgentThinking,
} from '@nessie/schemas'

import { levelAccessOf } from './model-level-access.js'
import { effectiveModelResidency, type EffectiveModelResidency } from './model-residency.js'
import { readInferenceScopeRows } from './model-residency-store.js'
import {
  composeModelTierOffers,
  deploymentDefaultAssignment,
  deploymentDefaultModel,
  type DeploymentModelConfig,
  type PlaceModelTierOffers,
} from './model-tier-offers.js'
import { readModelTierPlan, type ModelTierPlanSources } from './model-tier-plan.js'
import { readModelTierCatalogue, readModelTierChoices } from './model-tiers.js'

/**
 * What a tier of the organisation's models runs on for one team: the
 * installation's plan in the team's place, with the levels nobody may choose
 * there (No one) taken out.
 *
 * Every run on the organisation's models and every tier picker asks this one
 * function, so the answer can never name a model outside the place: a
 * ladder's hosts are checked again when it is read, including plans saved
 * before the current hosting rules, and the deployment default must pass too.
 *
 * Rule: docs/standards/inference-model-availability.md.
 */

export type OrganisationModelResolution =
  | {
    kind: 'assigned'
    /** The tier actually used: the one asked for, else the nearest offered below, else the lowest offered above. */
    tier: AgentModelTier
    provider: string
    model: string
    /** The effort the run sends: the level's Standard, moved by the agent's Thinking. */
    effort: AgentEffort
    /** The level's Standard thinking. */
    levelEffort: AgentEffort
    /** The level's Deep thinking; absent when Deep is not offered. */
    deepEffort?: AgentEffort
    residency: ModelResidency
  }
  | {
    /** The place has no ladder and the deployment's configured model is admitted there. */
    kind: 'deployment_default'
    provider: string
    model: string
    residency: ModelResidency
  }
  | {
    /** This installation has no model for the place, or none of its levels is offered. */
    kind: 'unavailable'
    residency: ModelResidency
  }

type ResolutionPrisma = Pick<PrismaClient, 'installationSetting' | 'scopedSetting'>

export type OrganisationModelTarget = {
  organizationId: string
  /** The agent's (or conversation's) team; null for an organisation-wide one, which answers to the organisation. */
  teamId: string | null
}

/**
 * Whether who may choose a level decides what runs: `apply` for an agent's
 * own tier (a No one level is skipped), `ignore` for what a run or a team
 * picks for itself (the utility model, a team's translation).
 */
export type LevelAccessUse = 'apply' | 'ignore'

/** Pure: a plan ladder, the place, access in force and the deployment default to an answer. */
export const resolveOrganisationModelFrom = (input: {
  access: ResolvedModelLevelAccess | null
  deploymentDefault: { model: string; provider: string } | null
  ladder: ModelTierLadder
  residency: ModelResidency
  thinking: StoredAgentThinking
  tier: AgentModelTier
}): OrganisationModelResolution => {
  if (input.ladder.length === 0) {
    // The deployment's model keeps today's behaviour: one level, its own effort, no Thinking.
    const fallback = deploymentDefaultAssignment(input.residency, input.deploymentDefault)
    return fallback
      ? { kind: 'deployment_default', model: fallback.model, provider: fallback.provider, residency: input.residency }
      : { kind: 'unavailable', residency: input.residency }
  }
  const offered = input.ladder.filter((assignment) =>
    isHostAllowedForResidency(input.residency, assignment.provider)
    && (!input.access || input.access[assignment.tier] !== 'no_one'))
  const assignment = resolveModelTierAssignment(offered, input.tier)
  if (!assignment) return { kind: 'unavailable', residency: input.residency }
  return {
    ...(assignment.deepEffort ? { deepEffort: assignment.deepEffort } : {}),
    effort: thinkingEffort(assignment, input.thinking),
    kind: 'assigned',
    levelEffort: assignment.effort,
    model: assignment.model,
    provider: assignment.provider,
    residency: input.residency,
    tier: assignment.tier,
  }
}

/** The model, effort and place a tier runs on for this team. */
export const resolveOrganisationModel = async (
  prisma: ResolutionPrisma,
  input: OrganisationModelTarget & {
    config: DeploymentModelConfig
    levelAccess: LevelAccessUse
    /** The agent's Thinking; omitted (Standard) for anything that is not an agent. */
    thinking?: StoredAgentThinking
    tier: AgentModelTier
  },
): Promise<OrganisationModelResolution> => {
  const [rows, plan] = await Promise.all([readInferenceScopeRows(prisma, input), readModelTierPlan(prisma)])
  const { residency } = effectiveModelResidency(rows)
  return resolveOrganisationModelFrom({
    access: input.levelAccess === 'apply' ? levelAccessOf(rows) : null,
    deploymentDefault: deploymentDefaultModel(input.config),
    ladder: plan.value.ladders[residency],
    residency,
    thinking: input.thinking ?? null,
    tier: input.tier,
  })
}

type PlaceOffersWithAccess = {
  place: EffectiveModelResidency
  offers: PlaceModelTierOffers
  access: ResolvedModelLevelAccess
}

const placeOffersWithAccess = async (
  prisma: ResolutionPrisma,
  input: OrganisationModelTarget & ModelTierPlanSources,
): Promise<PlaceOffersWithAccess> => {
  const [rows, plan, catalogue] = await Promise.all([
    readInferenceScopeRows(prisma, input),
    readModelTierPlan(prisma),
    readModelTierChoices(() => readModelTierCatalogue(input.catalogue)),
  ])
  const place = effectiveModelResidency(rows)
  const offers = await composeModelTierOffers(place.residency, {
    catalogue: catalogue.choices,
    deploymentDefault: deploymentDefaultModel(input.config),
    plan: plan.value,
    prices: input.prices,
  })
  return { access: levelAccessOf(rows), offers, place }
}

/**
 * The tiers a team's place offers, in order, each named from the live
 * catalogue and estimated at today's prices, before who may choose them is
 * taken into account. What a team picks for itself (its translation) reads
 * this. Empty when this installation has no model for the place.
 */
export const listModelTierOffers = async (
  prisma: ResolutionPrisma,
  input: OrganisationModelTarget & ModelTierPlanSources,
): Promise<PlaceModelTierOffers> => (await placeOffersWithAccess(prisma, input)).offers

/** The tiers offered for agents in a team: a No one tier left out, each with who may choose it. */
export type AdmittedModelTierOffers = Omit<PlaceModelTierOffers, 'tiers'> & {
  tiers: Array<ModelTierOffer & { access: ModelLevelAccess }>
}

/** The tiers offered for this team's agents, without who is asking. */
export const listAgentModelTierOffers = async (
  prisma: ResolutionPrisma,
  input: OrganisationModelTarget & ModelTierPlanSources,
): Promise<AdmittedModelTierOffers> => {
  const { access, offers } = await placeOffersWithAccess(prisma, input)
  return {
    ...offers,
    tiers: offers.tiers
      .filter((offer) => access[offer.tier] !== 'no_one')
      .map((offer) => ({ ...offer, access: access[offer.tier] })),
  }
}

/**
 * `GET /api/v1/inference/tiers`: the tiers one team's people may pick, in order,
 * in the team's place, each with who may choose it and whether the person
 * asking may; where the place comes from; and its regional surcharge.
 */
export const listCallerModelTierOffers = async (
  prisma: ResolutionPrisma,
  input: OrganisationModelTarget & ModelTierPlanSources & { isAdmin: boolean },
): Promise<ModelTierOffers> => {
  const { access, offers, place } = await placeOffersWithAccess(prisma, input)
  return {
    referenceCredits: offers.referenceCredits,
    residency: place.residency,
    residencySource: place.source,
    surchargePercent: MODEL_RESIDENCY_SURCHARGE_PERCENT[place.residency],
    tiers: offers.tiers
      .filter((offer) => access[offer.tier] !== 'no_one')
      .map((offer) => ({
        ...offer,
        access: access[offer.tier],
        selectable: mayChooseLevel(access[offer.tier], input.isAdmin),
      })),
  }
}
