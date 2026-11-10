import type { PrismaClient } from '@prisma/client'
import {
  resolveModelTierAssignment,
  type AgentEffort,
  type AgentModelTier,
  type ModelResidency,
  type ModelTierLadder,
  type ModelTierOffers,
} from '@nessie/schemas'

import { resolveModelResidency } from './model-residency.js'
import {
  composeModelTierOffers,
  deploymentDefaultAssignment,
  deploymentDefaultModel,
  type DeploymentModelConfig,
} from './model-tier-offers.js'
import { readModelTierPlan, type ModelTierPlanSources } from './model-tier-plan.js'
import { readModelTierCatalogue, readModelTierChoices } from './model-tiers.js'

/**
 * What a tier of the organisation's models runs on for one team: the
 * installation's plan under the team's residency.
 *
 * Every run on the organisation's models and every tier picker asks this one
 * function, so the answer can never name a model outside the residency: a
 * ladder's hosts are checked when the plan is saved, and the deployment
 * default is admitted only when its host passes the residency.
 *
 * Rule: docs/standards/inference-model-availability.md.
 */

export type OrganisationModelResolution =
  | {
    kind: 'assigned'
    /** The tier actually used: the one asked for, else the nearest assigned below, else the lowest above. */
    tier: AgentModelTier
    provider: string
    model: string
    effort: AgentEffort
    residency: ModelResidency
  }
  | {
    /** The residency has no ladder and the deployment's configured model is admitted there. */
    kind: 'deployment_default'
    provider: string
    model: string
    residency: ModelResidency
  }
  | {
    /** This installation has no model for the residency. */
    kind: 'unavailable'
    residency: ModelResidency
  }

type ResolutionPrisma = Pick<PrismaClient, 'installationSetting' | 'scopedSetting'>

export type OrganisationModelTarget = {
  organizationId: string
  /** The agent's (or conversation's) team; null for an organisation-wide one, which answers to the organisation. */
  teamId: string | null
}

/** Pure: a plan ladder, the residency and the deployment default to an answer. */
export const resolveOrganisationModelFrom = (input: {
  deploymentDefault: { model: string; provider: string } | null
  ladder: ModelTierLadder
  residency: ModelResidency
  tier: AgentModelTier
}): OrganisationModelResolution => {
  const assignment = resolveModelTierAssignment(input.ladder, input.tier)
  if (assignment) {
    return {
      effort: assignment.effort,
      kind: 'assigned',
      model: assignment.model,
      provider: assignment.provider,
      residency: input.residency,
      tier: assignment.tier,
    }
  }
  const fallback = deploymentDefaultAssignment(input.residency, input.deploymentDefault)
  return fallback
    ? { kind: 'deployment_default', model: fallback.model, provider: fallback.provider, residency: input.residency }
    : { kind: 'unavailable', residency: input.residency }
}

/** The model, effort and residency a tier runs on for this team. */
export const resolveOrganisationModel = async (
  prisma: ResolutionPrisma,
  input: OrganisationModelTarget & { config: DeploymentModelConfig; tier: AgentModelTier },
): Promise<OrganisationModelResolution> => {
  const [residency, plan] = await Promise.all([
    resolveModelResidency(prisma, input),
    readModelTierPlan(prisma),
  ])
  return resolveOrganisationModelFrom({
    deploymentDefault: deploymentDefaultModel(input.config),
    ladder: plan.value.ladders[residency],
    residency,
    tier: input.tier,
  })
}

/**
 * The tiers this team's people may pick, in order, under its residency, each
 * named from the live catalogue and estimated at today's prices. Empty when
 * this installation has no model for the residency.
 */
export const listModelTierOffers = async (
  prisma: ResolutionPrisma,
  input: OrganisationModelTarget & ModelTierPlanSources,
): Promise<ModelTierOffers> => {
  const [residency, plan, catalogue] = await Promise.all([
    resolveModelResidency(prisma, input),
    readModelTierPlan(prisma),
    readModelTierChoices(() => readModelTierCatalogue(input.catalogue)),
  ])
  return composeModelTierOffers(residency, {
    catalogue: catalogue.choices,
    deploymentDefault: deploymentDefaultModel(input.config),
    plan: plan.value,
    prices: input.prices,
  })
}
