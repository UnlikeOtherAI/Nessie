import { Prisma } from '@prisma/client'
import type { PrismaClient } from '@prisma/client'
import {
  defaultModelBaseUrl, resolveDefaultModelApiKey, sameModelOrigin,
  type ModelConfig, type ModelProvider,
} from '@nessie/config'
import { resolveModelName, resolveRuntimeProvider } from '@nessie/runtime'
export { resolveModelName, resolveRuntimeProvider } from '@nessie/runtime'
import {
  assertAgentModelFunding,
  type AgentFundingPin,
  type FundingOwnerAuthority,
  resolveSubscriptionCredential,
  ModelSubscriptionError,
  SUBSCRIPTION_ERROR_CODES,
  type SubscriptionSecretStore,
} from '@nessie/model-subscriptions'

/**
 * Providers this worker can actually dispatch to. Wider than the deployment
 * `ModelProvider` union: `openai-compatible` carries Ledger's arbitrary service
 * ids, and Responses subscription connectors exist only on personal lanes.
 */
export type RunnableProvider =
  | ModelProvider
  | 'openai-compatible'
  | 'codex-subscription'
  | 'grok-subscription'

export type ResolvedProviderConfig = {
  apiKey: string
  baseUrl?: string
  connectorKind?: 'compiled' | 'openai-compatible'
  model: string
  providerKey: string
  /**
   * Set when this call spends a person's own subscription instead of the
   * organization's Ledger credits. Carried through dispatch so the ledger event
   * can record the purse structurally and a failure can be matched against the
   * exact credential generation that failed.
   */
  subscription?: {
    subscriptionId: string
    epoch: number
    providerKey: string
  }
  /** Adapter-declared transport headers for a subscription-routed call. */
  extraHeaders?: Record<string, string>
}

/**
 * The run's pinned lane, resolved once at admission. Present only for a
 * subscription-routed run.
 */
export type StageSubscriptionBinding = {
  /** The run's admitted grant and its owner's live proof; checked around every credential read. */
  funding?: { pin: AgentFundingPin; ownerAuthority: FundingOwnerAuthority }
  epoch?: number
  subscriptionId: string
  ownerUserId: string
  secretStore: SubscriptionSecretStore | null
}

/**
 * Narrow to the providers the DEPLOYMENT can be configured with — the ones that
 * have a default model and a legacy environment key.
 *
 * `openai-compatible` is excluded because Ledger supplies its model id, and
 * the Responses subscription connectors because they only exist on a personal
 * lane, which returns above with its own credential and model.
 */
const isDeploymentProvider = (
  provider: RunnableProvider | null,
): provider is ModelProvider =>
  provider !== null
  && provider !== 'openai-compatible'
  && provider !== 'codex-subscription'
  && provider !== 'grok-subscription'

export const resolveStageApiKey = (input: {
  baseUrl?: string | null
  modelConfig: ModelConfig
  runtimeProvider: RunnableProvider | null
}): string => {
  const { modelConfig, runtimeProvider } = input
  const destination = input.baseUrl ?? modelConfig.baseUrl
    ?? defaultModelBaseUrl(runtimeProvider ?? '')
  // A deployment URL/key pair owns its destination, including Ledger. Tenant
  // URLs and legacy env-reference bindings cannot redirect either credential.
  if (modelConfig.baseUrl) {
    return sameModelOrigin(destination, modelConfig.baseUrl) ? modelConfig.apiKey ?? '' : ''
  }
  if (!isDeploymentProvider(runtimeProvider)
    || !sameModelOrigin(destination, defaultModelBaseUrl(runtimeProvider))) return ''
  return (runtimeProvider === modelConfig.provider ? modelConfig.apiKey : undefined)
    ?? resolveDefaultModelApiKey(runtimeProvider, destination) ?? ''
}

export const resolveStageProviderConfig = async (
  prisma: PrismaClient,
  input: {
    modelConfig: ModelConfig
    organizationId: string
    providerKey: string
    requestedModel: string
    routeSource: 'direct' | 'routing-profile'
    /** Pinned at run admission; absent for every ordinary Ledger run. */
    subscription?: StageSubscriptionBinding | null
  },
): Promise<ResolvedProviderConfig> => {
  // A pinned subscription short-circuits the whole deployment/organization
  // chain: the credential, the destination and the connector all come from the
  // adapter, and nothing about Ledger applies. Signing needs no special case —
  // the effective base URL is not a Ledger origin, so the existing identity
  // resolver already declines to attach Nessie/UOA assertions to it.
  if (input.subscription) {
    const funding = input.subscription.funding
    if (funding) await assertAgentModelFunding(prisma, {
      organizationId: input.organizationId, subscriptionId: input.subscription.subscriptionId,
      ownerUserId: input.subscription.ownerUserId, pin: funding.pin, ownerAuthority: funding.ownerAuthority,
    })
    const resolved = await resolveSubscriptionCredential(
      { prisma, secretStore: input.subscription.secretStore, ownerAuthority: funding?.ownerAuthority },
      {
        expectedOwnerUserId: input.subscription.ownerUserId,
        organizationId: input.organizationId,
        subscriptionId: input.subscription.subscriptionId,
      },
    )
    if (funding) {
      if (funding.pin.model !== input.requestedModel) throw new ModelSubscriptionError(
        SUBSCRIPTION_ERROR_CODES.NOT_ACTIVE, 'This model is not authorized by the agent’s personal connection assignment.')
      await assertAgentModelFunding(prisma, {
        organizationId: input.organizationId, subscriptionId: input.subscription.subscriptionId,
        ownerUserId: input.subscription.ownerUserId, pin: funding.pin, ownerAuthority: funding.ownerAuthority,
      })
    }
    if (input.subscription.epoch !== undefined && input.subscription.epoch !== resolved.epoch) {
      throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.EPOCH_CONFLICT,
        'This run’s personal subscription changed. Start a new run after reconnecting.')
    }
    return {
      apiKey: resolved.accessToken,
      baseUrl: resolved.baseUrl,
      connectorKind:
        resolved.runtimeProvider === 'openai-compatible' ? 'openai-compatible' : 'compiled',
      ...(resolved.extraHeaders ? { extraHeaders: resolved.extraHeaders } : {}),
      model: input.requestedModel,
      providerKey: resolved.runtimeProvider,
      subscription: {
        epoch: resolved.epoch,
        providerKey: resolved.providerKey,
        subscriptionId: resolved.subscriptionId,
      },
    }
  }

  const runtimeProvider = resolveRuntimeProvider(input.providerKey)
  const providerRows = await prisma.$queryRaw<
    Array<{
      baseUrl: string | null
      connectorKind: 'compiled' | 'openai_compatible'
      id: string
    }>
  >(
    Prisma.sql`
      SELECT
        p.id,
        p.connector_kind::text AS "connectorKind",
        p.base_url AS "baseUrl"
      FROM inference_providers p
      WHERE p.organization_id = ${input.organizationId}::uuid
        AND p.provider_key = ${input.providerKey}
        AND p.enabled = true
        AND p.lifecycle_status = 'approved'
      LIMIT 1
    `,
  )

  const providerRecord = providerRows[0]
  if (input.routeSource === 'routing-profile' && !providerRecord) {
    throw new Error(`Routing profile provider ${input.providerKey} is not runnable`)
  }

  const connectorKind =
    providerRecord?.connectorKind === 'openai_compatible'
      ? 'openai-compatible'
      : 'compiled'

  const baseUrl = input.modelConfig.baseUrl ?? providerRecord?.baseUrl ?? undefined
  const apiKey = resolveStageApiKey({
    baseUrl,
    modelConfig: input.modelConfig,
    runtimeProvider,
  })

  if (!apiKey) {
    throw new Error(`Missing API key for provider ${input.providerKey}`)
  }

  return {
    apiKey,
    // A deployment-wide base URL is the routing chokepoint (production points
    // this at Ledger). It intentionally wins over legacy per-org provider URLs
    // so an agent selection cannot bypass metering or signed attribution.
    baseUrl,
    connectorKind,
    model: isDeploymentProvider(runtimeProvider)
      ? resolveModelName(runtimeProvider, input.requestedModel)
      : input.requestedModel,
    providerKey: input.providerKey,
  }
}
