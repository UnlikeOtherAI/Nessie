import type { PrismaClient } from '@prisma/client'
import type { ModelConfig } from '@nessie/config'
import { createInferenceService, isLedgerEndpoint, type ModelProviderConfig } from '@nessie/runtime'
import { findLedgerModelOutputTokenCap } from '@nessie/team-admin'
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
}

export const resolveStageOutputTokens = (input: {
  capabilityMaxOutputTokens?: number
  requiresProviderOutputLimit?: boolean
  requestedMaxOutputTokens?: number
}): number | undefined => input.requestedMaxOutputTokens === undefined
  ? input.requiresProviderOutputLimit ? input.capabilityMaxOutputTokens : undefined
  : Math.min(input.requestedMaxOutputTokens, input.capabilityMaxOutputTokens ?? Number.POSITIVE_INFINITY)

export const createStageInferenceService = (config: ResolvedProviderConfig) => {
  const provider = resolveRuntimeProvider(config.providerKey)
    ?? (config.connectorKind === 'openai-compatible' || isLedgerEndpoint(config.baseUrl) ? 'openai-compatible' : null)
  if (!provider) throw new Error(`Provider ${config.providerKey} is not runnable`)
  const serviceConfig: ModelProviderConfig = {
    apiKey: config.apiKey, baseUrl: config.baseUrl, modelName: config.model,
    provider, serviceId: config.providerKey,
    ...(config.extraHeaders ? { extraHeaders: config.extraHeaders } : {}),
  }
  return { service: createInferenceService(serviceConfig), provider }
}

export const resolveProviderOutputCapacity = async (input: {
  config: ResolvedProviderConfig
  capabilityMaxOutputTokens?: number
  requestHeaders?: Record<string, string>
  admitted?: InferenceOutputCapacity
}): Promise<InferenceOutputCapacity> => {
  const { config } = input
  if (input.admitted) {
    if (input.admitted.provider !== config.providerKey || input.admitted.model !== config.model
      || input.admitted.baseUrl !== config.baseUrl) {
      throw new Error('The provider output capacity does not match this admitted model.')
    }
    return input.admitted
  }
  // Ledger owns the exact hosted service/model metadata. Never borrow another
  // model's limit or substitute a context window for completion capacity.
  const maxOutputTokens = config.baseUrl && isLedgerEndpoint(config.baseUrl)
    ? await findLedgerModelOutputTokenCap({
      config: { apiKey: config.apiKey, baseUrl: config.baseUrl },
      ledgerPublicUrl: new URL(config.baseUrl).origin, model: config.model, provider: config.providerKey,
      ...(input.requestHeaders ? { requestHeaders: input.requestHeaders } : {}),
    })
    : input.capabilityMaxOutputTokens
  return { provider: config.providerKey, model: config.model, baseUrl: config.baseUrl, maxOutputTokens }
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
  const { service, provider } = createStageInferenceService(config)
  const capabilities = await service.getCapabilities(config.model)
  const capacity = await resolveProviderOutputCapacity({ config,
    capabilityMaxOutputTokens: capabilities.effectiveSnapshot.maxOutputTokens,
    requestHeaders: await input.requestHeadersForProvider?.(config),
  })
  if (provider === 'kimi' && capacity.maxOutputTokens === undefined) {
    throw new Error('Kimi model metadata is temporarily unavailable')
  }
  return capacity
}
