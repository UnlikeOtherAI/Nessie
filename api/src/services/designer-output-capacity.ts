import type { ModelConfig } from '@nessie/config'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createInferenceService, isLedgerEndpoint, type LedgerIdentityService } from '@nessie/runtime'
import { ledgerAgentModelCatalogRequestHeaders, resolveModelOutputTokenCap } from '@nessie/team-admin'

/**
 * The designers' model's real completion capacity, resolved once per request
 * beside the model itself, the way the worker resolves a run's
 * (`resolveModelOutputTokenCap`). A designer turn carries no ceiling of its
 * own, so a large tool call is never cut off part-way; when nobody publishes a
 * capacity the provider applies its own.
 */
export const resolveDesignerOutputTokens = async (input: {
  actorContext: AuthorizedActionContext
  config: ModelConfig
  ledgerIdentity: LedgerIdentityService | null
  model: string
}): Promise<number | undefined> => {
  const { config, model } = input
  const service = createInferenceService(config)
  try {
    const capabilities = await service.getCapabilities(model)
    return await resolveModelOutputTokenCap({
      apiKey: config.apiKey, baseUrl: config.baseUrl, model,
      provider: config.serviceId ?? config.provider,
      capabilityMaxOutputTokens: capabilities.effectiveSnapshot.maxOutputTokens,
      ...(isLedgerEndpoint(config.baseUrl)
        ? { requestHeaders: await ledgerAgentModelCatalogRequestHeaders(input) }
        : {}),
    })
  } finally {
    service.close()
  }
}
