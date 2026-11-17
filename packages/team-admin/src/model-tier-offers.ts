import type { ModelConfig } from '@nessie/config'
import { resolveDirectModelSelection } from '@nessie/runtime'
import {
  DEFAULT_AGENT_MODEL_TIER,
  isHostAllowedForResidency,
  MODEL_RESIDENCIES,
  sortModelTierLadder,
  type ModelResidency,
  type ModelTierAssignment,
  type ModelTierChoice,
  type ModelTierLadder,
  type ModelTierOffer,
  type ModelTierPlan,
} from '@nessie/schemas'

import { modelPairKey } from './inference-model-availability.js'
import { estimateModelPairs, type ModelTierPriceSource } from './model-tier-estimates.js'

/**
 * The tiers a place offers, from the installation's
 * plan: each assignment of the residency's ladder in tier order, named from
 * the live catalogue and estimated at today's prices.
 *
 * A residency with no ladder runs on the deployment's configured model — what
 * an agent with no model has always run on — when that model's host is one the
 * residency admits, so Anywhere always falls back to it and a fresh install
 * with no plan works exactly as before. It is offered as one Medium tier at
 * Medium effort.
 *
 * Rule: docs/standards/inference-model-availability.md.
 */

/** The deployment's configured model, as `resolveDirectModelSelection` resolves an agent with none. */
export type DeploymentDefaultModel = { model: string; provider: string }

export type DeploymentModelConfig = Pick<ModelConfig, 'modelName' | 'provider' | 'serviceId'>

/** What an agent with no model of its own runs on here; null when none is configured. */
export const deploymentDefaultModel = (config: DeploymentModelConfig): DeploymentDefaultModel | null => {
  try {
    return resolveDirectModelSelection({ model: null, provider: null }, {
      provider: config.provider,
      ...(config.modelName ? { modelName: config.modelName } : {}),
      ...(config.serviceId ? { serviceId: config.serviceId } : {}),
    })
  } catch {
    return null
  }
}

/** The deployment default as the one tier a residency with no ladder offers, when its host is admitted there. */
export const deploymentDefaultAssignment = (
  residency: ModelResidency,
  deploymentDefault: DeploymentDefaultModel | null,
): ModelTierAssignment | null =>
  deploymentDefault && isHostAllowedForResidency(residency, deploymentDefault.provider)
    ? { ...deploymentDefault, effort: 'medium', tier: DEFAULT_AGENT_MODEL_TIER }
    : null

/** The tiers one place offers, before who may choose them is taken into account. */
export type PlaceModelTierOffers = {
  referenceCredits: number | null
  residency: ModelResidency
  tiers: ModelTierOffer[]
}

export type ModelTierOfferSources = {
  /** The live catalogue, or null when it could not be read: names then fall back to the ids. */
  catalogue: ReadonlyArray<ModelTierChoice> | null
  deploymentDefault: DeploymentDefaultModel | null
  plan: Pick<ModelTierPlan, 'creditsPerUsd' | 'ladders' | 'referenceCredits'>
  prices: ModelTierPriceSource
}

const namedOffer = (
  assignment: ModelTierAssignment,
  listed: ReadonlyMap<string, ModelTierChoice> | null,
): Omit<ModelTierOffer, 'estimate'> => {
  const choice = listed?.get(modelPairKey(assignment.provider, assignment.model))
  return {
    ...(assignment.deepEffort ? { deepEffort: assignment.deepEffort } : {}),
    displayName: choice?.displayName ?? assignment.model,
    effort: assignment.effort,
    model: assignment.model,
    provider: assignment.provider,
    providerDisplayName: choice?.providerDisplayName ?? assignment.provider,
    tier: assignment.tier,
  }
}

/**
 * The offers of one ladder. An assignment the readable catalogue no longer
 * lists is not offered; an unreadable catalogue keeps the admitted assignments.
 * Hosting rules apply to stored plans too. Only an originally empty ladder
 * offers the admitted deployment default, whether or not the catalogue lists it.
 */
const offersOfLadder = async (
  residency: ModelResidency,
  ladder: ModelTierLadder,
  sources: ModelTierOfferSources,
): Promise<Omit<PlaceModelTierOffers, 'residency'>> => {
  const listed = sources.catalogue
    ? new Map(sources.catalogue.map((choice) => [modelPairKey(choice.provider, choice.model), choice]))
    : null
  const sorted = sortModelTierLadder(ladder)
  const fallback = sorted.length === 0 ? deploymentDefaultAssignment(residency, sources.deploymentDefault) : null
  const offered = fallback
    ? [namedOffer(fallback, listed)]
    : sorted
      .filter((assignment) => isHostAllowedForResidency(residency, assignment.provider))
      .filter((assignment) => !listed || listed.has(modelPairKey(assignment.provider, assignment.model)))
      .map((assignment) => namedOffer(assignment, listed))
  const tiers = await estimateModelPairs(offered, sources.plan, sources.prices)
  return {
    referenceCredits: tiers.some((tier) => tier.estimate !== null) ? sources.plan.referenceCredits : null,
    tiers,
  }
}

/** The tiers one place offers. */
export const composeModelTierOffers = async (
  residency: ModelResidency,
  sources: ModelTierOfferSources,
): Promise<PlaceModelTierOffers> => ({
  residency,
  ...await offersOfLadder(residency, sources.plan.ladders[residency], sources),
})

/** Every residency's offers, as the operator's preview and the residency picker show them. */
export const composeModelTierOffersByResidency = async (
  sources: ModelTierOfferSources,
): Promise<{
  ladders: Record<ModelResidency, ModelTierOffer[]>
  referenceCredits: number | null
}> => {
  const answers = await Promise.all(MODEL_RESIDENCIES.map((residency) => composeModelTierOffers(residency, sources)))
  const ladders = Object.fromEntries(answers.map((answer) => [answer.residency, answer.tiers])) as
    Record<ModelResidency, ModelTierOffer[]>
  return {
    ladders,
    referenceCredits: answers.some((answer) => answer.referenceCredits !== null) ? sources.plan.referenceCredits : null,
  }
}
