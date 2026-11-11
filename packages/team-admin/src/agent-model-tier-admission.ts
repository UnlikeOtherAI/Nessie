import type { PrismaClient } from '@prisma/client'
import type { ModelConfig } from '@nessie/config'
import {
  AGENT_MODEL_TIER_ERROR_CODES,
  type AgentModelTier,
  type ModelTierOffers,
} from '@nessie/schemas'

import { AgentModelSelectionError } from './agent-model-selection-error.js'
import { isPersonalModelProvider } from './model-lanes.js'
import type { ModelTierCatalogueSource } from './model-tiers.js'
import { listModelTierOffers, resolveOrganisationModel } from './model-tier-resolution.js'

/**
 * Whether an agent may be put on a tier of the organisation's models.
 *
 * A tier is admitted when the agent's team's residency offers it — the tier
 * itself, not a neighbour resolution would fall back to. A residency with no
 * model at all refuses every new organisation-lane choice. An unchanged choice
 * always passes, so the operator moving the plan never blocks an edit.
 *
 * Rule: docs/standards/inference-model-availability.md.
 */

/** The deployment configuration a tier answer needs: Ledger's address and the configured default model. */
export type AgentModelTierConfig = Pick<ModelConfig, 'apiKey' | 'baseUrl' | 'modelName' | 'provider' | 'serviceId'>

export type AgentModelTierSources = {
  config: AgentModelTierConfig
  ledgerPublicUrl?: string
  requestHeaders?: Record<string, string> | (() => Promise<Record<string, string>>)
}

/** Offers without estimates: admission needs the tiers, not their prices. */
const NO_PRICES = async () => new Map()

const catalogueOf = (sources: AgentModelTierSources): ModelTierCatalogueSource => ({
  config: sources.config,
  ...(sources.ledgerPublicUrl ? { ledgerPublicUrl: sources.ledgerPublicUrl } : {}),
  requestHeaders: async () => typeof sources.requestHeaders === 'function'
    ? sources.requestHeaders()
    : sources.requestHeaders ?? {},
})

/** The tiers one team is offered, without estimates. */
export const listAdmittedModelTiers = (
  prisma: Pick<PrismaClient, 'installationSetting' | 'scopedSetting'>,
  input: AgentModelTierSources & { organizationId: string; teamId: string | null },
): Promise<ModelTierOffers> => listModelTierOffers(prisma, {
  catalogue: catalogueOf(input),
  config: input.config,
  organizationId: input.organizationId,
  prices: NO_PRICES,
  teamId: input.teamId,
})

/** A named organisation-paid pair: only a tier may be chosen on the organisation's models. */
export const assertNoOrganisationModelPair = (fields: {
  model?: string | null | undefined
  provider?: string | null | undefined
}): void => {
  const provider = fields.provider?.trim() || null
  const model = fields.model?.trim() || null
  if ((provider || model) && !isPersonalModelProvider(provider)) {
    throw new AgentModelSelectionError(
      AGENT_MODEL_TIER_ERROR_CODES.TIER_REQUIRED,
      'Choose a level for the organisation’s models; a model cannot be named directly.',
    )
  }
}

/**
 * Refuse a new organisation-lane choice the agent's team cannot run.
 * `previousTier` is the agent's tier before the write when it was already on
 * the organisation's models, else null (create, or a move off a personal model).
 */
export const assertAgentModelTierAdmitted = async (
  prisma: Pick<PrismaClient, 'installationSetting' | 'scopedSetting'>,
  input: AgentModelTierSources & {
    organizationId: string
    previousTier: AgentModelTier | null
    teamId: string | null
    tier: AgentModelTier
  },
): Promise<void> => {
  if (input.previousTier === input.tier) return
  const resolution = await resolveOrganisationModel(prisma, {
    config: input.config,
    organizationId: input.organizationId,
    teamId: input.teamId,
    tier: input.tier,
  })
  if (resolution.kind === 'unavailable') {
    throw new AgentModelSelectionError(
      AGENT_MODEL_TIER_ERROR_CODES.RESIDENCY_HAS_NO_MODEL,
      'No model is set up for where this team’s models may run. '
        + 'An organisation owner or admin can choose another residency under Admin › AI models.',
    )
  }
  const offers = await listAdmittedModelTiers(prisma, input)
  if (!offers.tiers.some((offer) => offer.tier === input.tier)) {
    throw new AgentModelSelectionError(
      AGENT_MODEL_TIER_ERROR_CODES.TIER_UNAVAILABLE,
      'That level is not offered to this team. Choose one of the levels listed.',
    )
  }
}

