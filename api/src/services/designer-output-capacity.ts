import type { ModelConfig } from '@nessie/config'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { isLedgerEndpoint, type LedgerIdentityService, type ModelClient } from '@nessie/runtime'
import { ledgerAgentModelCatalogRequestHeaders, resolveModelOutputTokenCap } from '@nessie/team-admin'

/**
 * The designers' model's real completion capacity, resolved once per request
 * beside the model itself, the way the worker resolves a run's
 * (`resolveModelOutputTokenCap`). A designer turn carries no ceiling of its
 * own, so a large tool call is never cut off part-way; when nobody publishes a
 * capacity the provider applies its own. The capabilities come from the shared
 * client the designers call, so they describe the same connector and key.
 */
export const resolveDesignerOutputTokens = async (input: {
  actorContext: AuthorizedActionContext
  config: ModelConfig
  ledgerIdentity: LedgerIdentityService | null
  model: string
  modelClient: ModelClient
}): Promise<number | undefined> => {
  const { config, model } = input
  const capabilities = await input.modelClient.getCapabilities(model)
  return resolveModelOutputTokenCap({
    apiKey: config.apiKey, baseUrl: config.baseUrl, model,
    provider: config.serviceId ?? config.provider,
    capabilityMaxOutputTokens: capabilities.effectiveSnapshot.maxOutputTokens,
    ...(isLedgerEndpoint(config.baseUrl)
      ? { requestHeaders: await ledgerAgentModelCatalogRequestHeaders(input) }
      : {}),
  })
}
