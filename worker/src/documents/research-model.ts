import { loadConfig } from '@nessie/config'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, AgentModelOption } from '@nessie/schemas'
import type { LedgerIdentityService } from '@nessie/runtime'
import {
  isModelPairSelectableAtScope, ledgerAgentModelCatalogRequestHeaders, listLedgerAgentModels,
  listLedgerModelServicePrices, loadScopeDisabledModelPairs,
} from '@nessie/team-admin'
import type { UtilityModel } from '../run/execute/utility-model.js'

type Price = { provider: string; model: string; inputPerMillion: number | null; outputPerMillion: number | null }

/** Compare published USD token rates for the reader's bounded input/output shape; unknown is never free. */
export const chooseDocumentResearchModel = (
  models: AgentModelOption[], prices: Price[], configuredModel?: string, configuredProvider?: string,
): UtilityModel | null => {
  const priced = models.flatMap(model => {
    if (configuredModel && model.model !== configuredModel) return []
    if (configuredProvider && model.provider !== configuredProvider) return []
    const price = prices.find(rate => rate.model === model.model && rate.provider === model.provider)
    if (price?.inputPerMillion == null || price.outputPerMillion == null) return []
    return [{ ...model, score: price.inputPerMillion * 3 + price.outputPerMillion }]
  }).sort((a, b) => a.score - b.score || a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model))
  const chosen = priced[0]
  return chosen ? { provider: chosen.provider, model: chosen.model } : null
}

/** Resolve on demand through the signed catalogue and the picker’s team exclusions. */
export const resolveDocumentResearchModel = async (prisma: PrismaClient, input: {
  actorContext: AuthorizedActionContext; ledgerIdentity: LedgerIdentityService | null
}): Promise<UtilityModel | null> => {
  const requestHeaders = await ledgerAgentModelCatalogRequestHeaders(input)
  const catalogInput = { config: loadConfig().model, requestHeaders,
    ...(process.env.LEDGER_PUBLIC_URL ? { ledgerPublicUrl: process.env.LEDGER_PUBLIC_URL } : {}) }
  const [models, prices, disabled] = await Promise.all([
    listLedgerAgentModels(catalogInput), listLedgerModelServicePrices(catalogInput),
    loadScopeDisabledModelPairs(prisma, input.actorContext.tenant.organizationId,
      input.actorContext.tenant.teamId),
  ])
  return chooseDocumentResearchModel(models.filter(model =>
    isModelPairSelectableAtScope(disabled, model.provider, model.model)), prices,
  process.env.NESSIE_DOCUMENT_RESEARCH_MODEL?.trim(), process.env.NESSIE_DOCUMENT_RESEARCH_PROVIDER?.trim())
}
