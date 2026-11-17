import type { PrismaClient } from '@prisma/client'
import type { ModelConfig } from '@nessie/config'
import {
  AGENT_MODEL_TIER_ERROR_CODES,
  thinkingOptionsFor,
  type AgentModelTier,
  type AuthorizedActionContext,
  type StoredAgentThinking,
} from '@nessie/schemas'

import { AgentModelSelectionError } from './agent-model-selection-error.js'
import { isModelLevelAdmin } from './model-level-access.js'
import { isPersonalModelProvider } from './model-lanes.js'
import type { ModelTierCatalogueSource } from './model-tiers.js'
import {
  listAgentModelTierOffers,
  resolveOrganisationModel,
  type AdmittedModelTierOffers,
  type OrganisationModelResolution,
} from './model-tier-resolution.js'

/**
 * Whether an agent may be put on a tier of the organisation's models, with a
 * Thinking choice.
 *
 * A changed tier is admitted when the agent's team's place offers it — the
 * tier itself, not a neighbour resolution would fall back to, and not a tier
 * set to No one — and, for a tier open to admins only, when the person
 * choosing is an admin (`isModelLevelAdmin`). A newly chosen Thinking must be
 * one the tier offers. A place with no model at all refuses every new
 * organisation-lane choice. An unchanged choice always passes, so the
 * operator moving the plan, or an organisation tightening a level, never
 * blocks an edit.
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

/** Who is choosing a level: decides whether an Admins only level is theirs to choose. */
export type ModelLevelChooser = {
  sourceActor?: AuthorizedActionContext | undefined
  userId: string | null
  /** The caller's verified organisation standing; omitted where only the membership row can answer. */
  isOrganizationAdmin?: boolean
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

/** The tiers one team's agents are offered, each with who may choose it, without estimates. */
export const listAdmittedModelTiers = (
  prisma: Pick<PrismaClient, 'installationSetting' | 'scopedSetting'>,
  input: AgentModelTierSources & { organizationId: string; teamId: string | null },
): Promise<AdmittedModelTierOffers> => listAgentModelTierOffers(prisma, {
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

const noModel = () => new AgentModelSelectionError(
  AGENT_MODEL_TIER_ERROR_CODES.RESIDENCY_HAS_NO_MODEL,
  'No model is set up for where this team’s models run. '
    + 'An organisation owner or admin can choose another place under Admin › AI models.',
)

/** The Thinking options of what a tier resolved to; the deployment's model is offered as one Medium level. */
const thinkingOptionsOf = (resolution: Exclude<OrganisationModelResolution, { kind: 'unavailable' }>) =>
  thinkingOptionsFor(resolution.kind === 'assigned'
    ? { effort: resolution.levelEffort, ...(resolution.deepEffort ? { deepEffort: resolution.deepEffort } : {}) }
    : { effort: 'medium' })

const THINKING_WORDS = { deep: 'Deep thinking', quick: 'Quick thinking' } as const

/**
 * Refuse a new organisation-lane choice the agent's team cannot run, or that
 * the person choosing may not make. `previousTier` / `previousThinking` are
 * the agent's before the write when it was already on the organisation's
 * models, else null (create, or a move off a personal model).
 */
export const assertAgentModelTierAdmitted = async (
  prisma: Pick<PrismaClient, 'installationSetting' | 'organization' | 'organizationMember' | 'scopedSetting'
    | 'team' | 'teamMember'>,
  input: AgentModelTierSources & {
    chooser: ModelLevelChooser
    organizationId: string
    previousThinking: StoredAgentThinking
    previousTier: AgentModelTier | null
    teamId: string | null
    thinking: StoredAgentThinking
    tier: AgentModelTier
  },
): Promise<void> => {
  const tierChanged = input.previousTier !== input.tier
  const thinkingChosen = input.thinking !== null && (tierChanged || input.thinking !== input.previousThinking)
  if (!tierChanged && !thinkingChosen) return
  const resolution = await resolveOrganisationModel(prisma, {
    config: input.config,
    levelAccess: 'apply',
    organizationId: input.organizationId,
    teamId: input.teamId,
    thinking: input.thinking,
    tier: input.tier,
  })
  if (resolution.kind === 'unavailable') throw noModel()
  if (tierChanged) {
    const offer = (await listAdmittedModelTiers(prisma, input)).tiers.find((entry) => entry.tier === input.tier)
    if (!offer) {
      throw new AgentModelSelectionError(
        AGENT_MODEL_TIER_ERROR_CODES.TIER_UNAVAILABLE,
        'That level is not offered to this team. Choose one of the levels listed.',
      )
    }
    if (offer.access === 'admins' && !(await isModelLevelAdmin(prisma, {
      sourceActor: input.chooser.sourceActor,
      organizationId: input.organizationId,
      teamId: input.teamId,
      userId: input.chooser.userId,
      ...(input.chooser.isOrganizationAdmin === undefined
        ? {}
        : { isOrganizationAdmin: input.chooser.isOrganizationAdmin }),
    }))) {
      throw new AgentModelSelectionError(
        AGENT_MODEL_TIER_ERROR_CODES.TIER_ADMINS_ONLY,
        'Only admins can choose that level. Choose another level, or ask an owner or admin.',
      )
    }
  }
  if (thinkingChosen && !thinkingOptionsOf(resolution).includes(input.thinking!)) {
    throw new AgentModelSelectionError(
      AGENT_MODEL_TIER_ERROR_CODES.THINKING_UNAVAILABLE,
      `${THINKING_WORDS[input.thinking!]} is not offered on that level. Choose Standard.`,
    )
  }
}
