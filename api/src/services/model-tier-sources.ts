import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  createModelTierPriceHold,
  listLedgerModelServicePrices,
  type ModelTierCatalogueSource,
  type ModelTierPriceSource,
} from '@nessie/team-admin'

import { agentModelTierSourcesFor, type ModelTierSourceDeps } from './agent-model-tier-sources.js'

/**
 * Where the model-tier routes read Ledger from: the live catalogue, signed
 * with the caller's provenance exactly as the catalogue routes sign it, and
 * the model service's published prices, held by this server for at most a
 * minute and never persisted. Created once where the routes are registered,
 * so the hold's lifetime is the server's and nothing lives at module scope.
 */
export const createModelTierSources = (deps: ModelTierSourceDeps) => {
  const catalogueFor = (actorContext: AuthorizedActionContext): ModelTierCatalogueSource =>
    agentModelTierSourcesFor(deps, actorContext)

  const holdPrices = createModelTierPriceHold()
  const pricesFor = (actorContext: AuthorizedActionContext): ModelTierPriceSource => {
    const catalogue = catalogueFor(actorContext)
    return () => holdPrices(async () => listLedgerModelServicePrices({
      config: catalogue.config,
      ...(catalogue.ledgerPublicUrl ? { ledgerPublicUrl: catalogue.ledgerPublicUrl } : {}),
      requestHeaders: await catalogue.requestHeaders(),
    }))
  }

  /** Everything a tier answer needs: the catalogue, today's prices and the deployment's configured model. */
  const planSourcesFor = (actorContext: AuthorizedActionContext) => ({
    catalogue: catalogueFor(actorContext),
    config: deps.config.model,
    prices: pricesFor(actorContext),
  })

  return { catalogueFor, planSourcesFor, pricesFor }
}
