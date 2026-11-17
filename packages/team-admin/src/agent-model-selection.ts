import type { PrismaClient } from '@prisma/client'
import {
  listUserSubscriptions,
  resolveSubscriptionModels,
  type SubscriptionSecretStore,
  parseSubscriptionProviderColumn,
  requireSubscriptionAdapter,
  looksLikeSubscriptionProviderColumn,
} from '@nessie/model-subscriptions'
import {
  DEFAULT_AGENT_MODEL_TIER,
  ExecutorInferenceSourceSchema,
  type AgentModelTier,
  type AuthorizedActionContext,
  type StoredAgentThinking,
} from '@nessie/schemas'

import { AgentModelSelectionError } from './agent-model-selection-error.js'
import {
  assertAgentModelTierAdmitted,
  assertNoOrganisationModelPair,
  type AgentModelTierSources,
} from './agent-model-tier-admission.js'

export { AgentModelSelectionError }

/**
 * The ONE validator every agent write path uses — create, update, clone, the
 * Agent Store install, a built-in's private choice and the agent-management
 * tools alike.
 *
 * An agent is on one of two lanes. On the organisation's models it names a
 * tier (`modelTier`) and never a model, with a Thinking choice (`thinking`):
 * the tier must be offered to the agent's team and open to the person
 * choosing, and the Thinking offered on it (`assertAgentModelTierAdmitted`);
 * a named organisation-paid pair is refused (`AGENT_MODEL_TIER_REQUIRED`). On a person's own model it
 * names the pair: a `subscription/<key>` pair is checked against the acting
 * person's own links, a model on their computer against their binding.
 * Forking that decision per call site is how one path would end up accepting a
 * selection another refuses.
 *
 * Write-time validation is UX, not security: the run-time gate re-derives
 * ownership, liveness and residency on every dispatch and fails closed.
 *
 * Rule: docs/standards/inference-model-availability.md.
 */

export type AgentModelSelectionInput = {
  sourceActor?: AuthorizedActionContext | undefined
  agentId?: string
  localInferenceBindingId?: string | null
  subscriptionSecrets?: SubscriptionSecretStore | null
  /** The tier asked for, on the organisation's models. Never sent with a pair. */
  modelTier?: AgentModelTier | null | undefined
  /**
   * Thinking asked for on the organisation's models (`quick`, `deep`, or null
   * for Standard); undefined when the write does not touch it.
   */
  thinking?: StoredAgentThinking | undefined
  /** The agent's Thinking before the write; read only when `previousTier` says it was on the organisation's models. */
  previousThinking?: StoredAgentThinking
  /**
   * The acting person's verified organisation standing, when the caller has
   * one (a REST request's `isAdminActor`); otherwise the membership row
   * decides whether an Admins only level is theirs to choose.
   */
  actingUserIsOrganizationAdmin?: boolean
  /** The resulting pair after the write, not the patch; absent on the organisation's models. */
  model: string | null | undefined
  provider: string | null | undefined
  /** Explicit subscription pointer for a subscription selection. */
  modelSubscriptionId?: string | null | undefined
  organizationId: string
  /** Who is performing the write. A subscription must be theirs. */
  actingUserId: string | null | undefined
  /** Who will own the agent afterwards; defaults to the acting user. */
  ownerUserId?: string | null | undefined
  /**
   * The agent's tier BEFORE the write when it was already on the
   * organisation's models; null or omitted on create and on a move off a
   * person's own model. An unchanged tier always passes, so the plan moving
   * under an agent never blocks an edit of it.
   */
  previousTier?: AgentModelTier | null
  /** The agent's team, whose residency decides which tiers are offered. */
  teamId?: string | null | undefined
}

export type AgentModelSelectionResult = {
  /** Normalized pointer to persist. Null clears any previous selection. */
  modelSubscriptionId: string | null
  /** The tier to store when the result is the organisation's models; null on a person's own model. */
  modelTier: AgentModelTier | null
  /** The Thinking to store on the organisation's models; undefined on a person's own model, which keeps it. */
  thinking?: StoredAgentThinking
}

export const AGENT_MODEL_SELECTION_ERROR_CODES = {
  CONFLICT: 'AGENT_MODEL_SELECTION_CONFLICT',
  NOT_LINKED: 'AGENT_MODEL_SUBSCRIPTION_NOT_LINKED',
  NOT_OWNER: 'AGENT_MODEL_SUBSCRIPTION_NOT_OWNER',
  UNKNOWN_MODEL: 'AGENT_MODEL_SUBSCRIPTION_UNKNOWN_MODEL',
  UNKNOWN_PROVIDER: 'AGENT_MODEL_SUBSCRIPTION_UNKNOWN_PROVIDER',
} as const

const PERSONAL = (modelSubscriptionId: string | null): AgentModelSelectionResult =>
  ({ modelSubscriptionId, modelTier: null })

export const assertAgentModelSelection = async (
  prisma: PrismaClient,
  input: AgentModelSelectionInput & AgentModelTierSources,
): Promise<AgentModelSelectionResult> => {
  const provider = input.provider?.trim() || null
  const model = input.model?.trim() || null

  if (!provider && !model) {
    const tier = input.modelTier ?? input.previousTier ?? DEFAULT_AGENT_MODEL_TIER
    const previousThinking = input.previousTier ? input.previousThinking ?? null : null
    const thinking = input.thinking === undefined ? previousThinking : input.thinking
    await assertAgentModelTierAdmitted(prisma, {
      chooser: {
        sourceActor: input.sourceActor,
        userId: input.actingUserId ?? null,
        ...(input.actingUserIsOrganizationAdmin === undefined
          ? {}
          : { isOrganizationAdmin: input.actingUserIsOrganizationAdmin }),
      },
      config: input.config,
      ...(input.ledgerPublicUrl ? { ledgerPublicUrl: input.ledgerPublicUrl } : {}),
      ...(input.requestHeaders ? { requestHeaders: input.requestHeaders } : {}),
      organizationId: input.organizationId,
      previousThinking,
      previousTier: input.previousTier ?? null,
      teamId: input.teamId ?? null,
      thinking,
      tier,
    })
    return { modelSubscriptionId: null, modelTier: tier, thinking }
  }
  if (input.modelTier) {
    throw new AgentModelSelectionError(AGENT_MODEL_SELECTION_ERROR_CODES.CONFLICT,
      'Choose either a level or one of your own models, not both.')
  }
  if (input.thinking) {
    throw new AgentModelSelectionError(AGENT_MODEL_SELECTION_ERROR_CODES.CONFLICT,
      'Thinking applies to a level of the organisation’s models; your own model keeps its reasoning effort.')
  }
  assertNoOrganisationModelPair({ model, provider })

  if (provider === 'executor/chatgpt') {
    if (!input.agentId || !input.localInferenceBindingId || !input.actingUserId
      || input.ownerUserId !== input.actingUserId || input.modelSubscriptionId) {
      throw new AgentModelSelectionError(AGENT_MODEL_SELECTION_ERROR_CODES.NOT_OWNER,
        'Select your exact private ChatGPT connection before saving this model.')
    }
    const binding = await prisma.agentLocalInferenceBinding.findFirst({ where: {
      id: input.localInferenceBindingId, agentId: input.agentId, organizationId: input.organizationId,
      preparedEditorUserId: input.actingUserId, status: { in: ['pending', 'active'] },
    }, select: { modelName: true, inferenceSource: true } })
    const source = ExecutorInferenceSourceSchema.safeParse(binding?.inferenceSource)
    if (!binding || !source.success || source.data.kind !== 'chatgpt' || binding.modelName !== model) {
      throw new AgentModelSelectionError(AGENT_MODEL_SELECTION_ERROR_CODES.UNKNOWN_MODEL,
        'The selected ChatGPT model connection needs repair.')
    }
    return PERSONAL(null)
  }
  if (!looksLikeSubscriptionProviderColumn(provider)) {
    // A model on the person's computer is chosen through the binding they
    // prepared, which the writer activates and checks; a bare pair is not one.
    if (!input.localInferenceBindingId || input.modelSubscriptionId) {
      throw new AgentModelSelectionError(AGENT_MODEL_SELECTION_ERROR_CODES.NOT_OWNER,
        'Choose this model on your computer before saving it.')
    }
    return PERSONAL(null)
  }

  const providerKey = parseSubscriptionProviderColumn(provider)
  if (!providerKey) {
    throw new AgentModelSelectionError(
      AGENT_MODEL_SELECTION_ERROR_CODES.UNKNOWN_PROVIDER,
      'That personal subscription provider is not available on this deployment.',
    )
  }
  if (!model) {
    throw new AgentModelSelectionError(
      AGENT_MODEL_SELECTION_ERROR_CODES.UNKNOWN_MODEL,
      'Choose a model for this subscription.',
    )
  }

  // An authorized editor may retain the exact current grant, never reuse it on another agent.
  if (input.agentId && input.modelSubscriptionId) {
    const agent = await prisma.agent.findFirst({ where: { id: input.agentId, organizationId: input.organizationId },
      select: { ownerUserId: true, model: true, provider: true, modelSubscriptionId: true } })
    if (agent && agent.ownerUserId === input.ownerUserId && agent.model === model
      && agent.provider === provider && agent.modelSubscriptionId === input.modelSubscriptionId) {
      return PERSONAL(input.modelSubscriptionId)
    }
  }

  const adapter = requireSubscriptionAdapter(providerKey)

  // An authorized editor selects their own connection, independently of the
  // agent's ownership. Creation keeps its existing owner/actor validation.
  const ownerUserId = input.agentId
    ? input.actingUserId ?? null : input.ownerUserId ?? input.actingUserId ?? null
  if (!ownerUserId) {
    throw new AgentModelSelectionError(
      AGENT_MODEL_SELECTION_ERROR_CODES.NOT_OWNER,
      'An agent must have an owner before it can run on a personal subscription.',
    )
  }
  if (input.actingUserId && ownerUserId !== input.actingUserId) {
    throw new AgentModelSelectionError(
      AGENT_MODEL_SELECTION_ERROR_CODES.NOT_OWNER,
      'Only the agent’s owner can put it on their own personal subscription.',
    )
  }

  const subscriptions = await listUserSubscriptions(
    { prisma, secretStore: null },
    { organizationId: input.organizationId, userId: ownerUserId },
  )
  const forProvider = subscriptions.filter((row) => row.provider === providerKey)
  if (forProvider.length === 0) {
    throw new AgentModelSelectionError(
      AGENT_MODEL_SELECTION_ERROR_CODES.NOT_LINKED,
      `Link a ${adapter.displayName} subscription before selecting its models.`,
    )
  }

  const assertSubscriptionModel = async (subscriptionId: string) => {
    let catalog
    try {
      catalog = await resolveSubscriptionModels({ prisma, secretStore: input.subscriptionSecrets ?? null }, {
        subscriptionId, organizationId: input.organizationId, expectedOwnerUserId: ownerUserId,
      })
    } catch {
      throw new AgentModelSelectionError(AGENT_MODEL_SELECTION_ERROR_CODES.UNKNOWN_MODEL,
        `${adapter.displayName} models could not be checked. Refresh models and try again.`)
    }
    const option = catalog.models.find((row) => row.model === model)
    if (!option || option.availability === 'unavailable') {
      throw new AgentModelSelectionError(AGENT_MODEL_SELECTION_ERROR_CODES.UNKNOWN_MODEL,
        option?.accessReason ?? `${adapter.displayName} does not offer that model for this account.`)
    }
  }

  // Two linked accounts at one provider must be told apart explicitly. Picking
  // "the most recent" would silently spend the wrong account — the same
  // ambiguity the comms coordinator refuses rather than guesses.
  const requested = input.modelSubscriptionId?.trim() || null
  if (requested) {
    const match = forProvider.find((row) => row.id === requested)
    if (!match) {
      throw new AgentModelSelectionError(
        AGENT_MODEL_SELECTION_ERROR_CODES.NOT_LINKED,
        'That personal subscription is not linked to this account.',
      )
    }
    await assertSubscriptionModel(match.id)
    return PERSONAL(match.id)
  }
  if (forProvider.length > 1) {
    throw new AgentModelSelectionError(
      AGENT_MODEL_SELECTION_ERROR_CODES.NOT_LINKED,
      `Choose which ${adapter.displayName} account this agent should use.`,
    )
  }
  const only = forProvider[0]!
  await assertSubscriptionModel(only.id)
  return PERSONAL(only.id)
}

