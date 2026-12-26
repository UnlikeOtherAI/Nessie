import type { PrismaClient } from '@prisma/client'
import type { ModelConfig } from '@nessie/config'
import {
  createCapabilityCatalog, createConnectorRegistry, createInferenceService, isLedgerEndpoint,
  type CapabilityCatalog, type ModelProviderConfig,
} from '@nessie/runtime'
import {
  ensurePublishedModelPriceForOrg,
  findLedgerModelInputTokenLimit,
  resolveModelOutputCapacityAndPrice,
  type LedgerModelServicePrice,
} from '@nessie/team-admin'
import {
  resolveRuntimeProvider, resolveStageProviderConfig,
  type ResolvedProviderConfig, type StageSubscriptionBinding,
} from './inference-provider.js'
import type { ProviderRequestHeadersResolver } from './inference-identity.js'

/** Ephemeral metadata for one exact admitted call, never a durable credential or allowance. */
export type InferenceOutputCapacity = {
  provider: string
  model: string
  baseUrl?: string
  maxOutputTokens?: number
  capabilityCatalog?: CapabilityCatalog
}

export const resolveStageOutputTokens = (input: {
  capabilityMaxOutputTokens?: number
  requiresProviderOutputLimit?: boolean
  requestedMaxOutputTokens?: number
}): number | undefined => input.requestedMaxOutputTokens === undefined
  ? input.requiresProviderOutputLimit ? input.capabilityMaxOutputTokens : undefined
  : Math.min(input.requestedMaxOutputTokens, input.capabilityMaxOutputTokens ?? Number.POSITIVE_INFINITY)

const assertCapacityBinding = (config: ResolvedProviderConfig, admitted: InferenceOutputCapacity): void => {
  if (admitted.provider !== config.providerKey || admitted.model !== config.model
    || admitted.baseUrl !== config.baseUrl) {
    throw new Error('The provider output capacity does not match this admitted model.')
  }
}

export const createStageInferenceService = (config: ResolvedProviderConfig, admitted?: InferenceOutputCapacity) => {
  if (admitted) assertCapacityBinding(config, admitted)
  const provider = resolveRuntimeProvider(config.providerKey)
    ?? (config.connectorKind === 'openai-compatible' || isLedgerEndpoint(config.baseUrl) ? 'openai-compatible' : null)
  if (!provider) throw new Error(`Provider ${config.providerKey} is not runnable`)
  const serviceConfig: ModelProviderConfig = {
    apiKey: config.apiKey, baseUrl: config.baseUrl, modelName: config.model,
    provider, serviceId: config.providerKey,
    ...(config.extraHeaders ? { extraHeaders: config.extraHeaders } : {}),
  }
  const registry = createConnectorRegistry()
  // Reuse the existing catalog only within this physical call. A new call gets
  // a fresh cache; credential/funding resolution still runs before stage entry.
  const capabilityCatalog = admitted?.capabilityCatalog ?? createCapabilityCatalog(registry)
  const service = createInferenceService(serviceConfig, { registry, capabilityCatalog })
  return { service, provider, capabilityCatalog }
}

export const resolveProviderOutputCapacity = async (input: {
  config: ResolvedProviderConfig
  capabilityMaxOutputTokens?: number
  requestHeaders?: Record<string, string>
  admitted?: InferenceOutputCapacity
}): Promise<InferenceOutputCapacity & { publishedPrice?: LedgerModelServicePrice | null }> => {
  const { config } = input
  if (input.admitted) {
    assertCapacityBinding(config, input.admitted)
    return input.admitted
  }
  // Ledger owns the exact hosted service/model metadata.
  const { maxOutputTokens, price } = await resolveModelOutputCapacityAndPrice({
    apiKey: config.apiKey, baseUrl: config.baseUrl, model: config.model, provider: config.providerKey,
    capabilityMaxOutputTokens: input.capabilityMaxOutputTokens,
    ...(input.requestHeaders ? { requestHeaders: input.requestHeaders } : {}),
  })
  return {
    provider: config.providerKey, model: config.model, baseUrl: config.baseUrl, maxOutputTokens,
    publishedPrice: price,
  }
}

/** Resolve before reserving root liability; carry the same ceiling through transport. */
export const resolveRunOutputCapacity = async (prisma: PrismaClient, input: {
  modelConfig: ModelConfig
  organizationId: string
  providerKey: string
  requestedModel: string
  requestHeadersForProvider?: ProviderRequestHeadersResolver
  subscription?: StageSubscriptionBinding | null
}): Promise<InferenceOutputCapacity> => {
  const config = await resolveStageProviderConfig(prisma, { ...input, routeSource: 'direct' })
  const { service, provider, capabilityCatalog } = createStageInferenceService(config)
  const capabilities = await service.getCapabilities(config.model)
  const { publishedPrice, ...capacity } = await resolveProviderOutputCapacity({ config,
    capabilityMaxOutputTokens: capabilities.effectiveSnapshot.maxOutputTokens,
    requestHeaders: await input.requestHeadersForProvider?.(config),
  })
  // Automatically seed missing `provider_default` pricing for this org from the
  // Ledger catalog response we just fetched, so unattended orgs never log $0.00.
  if (publishedPrice && !input.subscription && typeof prisma.modelPricingProfile?.findFirst === 'function') {
    await ensurePublishedModelPriceForOrg(prisma, input.organizationId, publishedPrice).catch((error: unknown) => {
      console.warn('[pricing] could not seed model pricing from Ledger metadata', {
        error: error instanceof Error ? error.message : String(error),
        model: publishedPrice.model,
        organizationId: input.organizationId,
        provider: publishedPrice.provider,
      })
    })
  }
  if (provider === 'kimi' && capacity.maxOutputTokens === undefined) {
    throw new Error('Kimi model metadata is temporarily unavailable')
  }
  return { ...capacity, capabilityCatalog }
}

/** How long a run's admission waits for the advisory window before using its own table. */
export const INPUT_LIMIT_DEADLINE_MS = 2_000

/**
 * Ledger's published input limit for a run's exact hosted model, or undefined
 * when the route is not Ledger's or nothing usable is published. Advisory: a
 * failed or slow read answers undefined, never an error, and the deadline
 * aborts a catalogue request still in flight.
 */
export const resolveRunInputTokenLimit = async (prisma: PrismaClient, input: {
  modelConfig: ModelConfig
  organizationId: string
  providerKey: string
  requestedModel: string
  requestHeadersForProvider?: ProviderRequestHeadersResolver
}, deadlineMs = INPUT_LIMIT_DEADLINE_MS): Promise<number | undefined> => {
  const read = async (signal: AbortSignal): Promise<number | undefined> => {
    const config = await resolveStageProviderConfig(prisma, { ...input, routeSource: 'direct' })
    if (!config.baseUrl || !isLedgerEndpoint(config.baseUrl)) return undefined
    const requestHeaders = await input.requestHeadersForProvider?.(config)
    return findLedgerModelInputTokenLimit({
      config: { apiKey: config.apiKey, baseUrl: config.baseUrl },
      ledgerPublicUrl: new URL(config.baseUrl).origin, model: config.model, provider: config.providerKey,
      ...(requestHeaders ? { requestHeaders } : {}),
      signal,
    })
  }
  // The race also bounds the provider lookup and signing, which take no signal.
  const abandoned = new AbortController()
  let timer: NodeJS.Timeout | undefined
  const deadline = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      abandoned.abort()
      resolve(undefined)
    }, deadlineMs)
  })
  try {
    return await Promise.race([read(abandoned.signal), deadline])
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}
