import type { PrismaClient } from '@prisma/client'
import type { ModelConfig } from '@nessie/config'
import { recomputeTokenLedgerCosts, type LedgerIdentityService } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  ledgerAgentModelCatalogRequestHeaders,
  listLedgerModelServicePrices,
  modelServicePricingNeeded,
  writeModelServicePrices,
  type ModelServicePricingWriteResult,
} from '@nessie/team-admin'

export { modelServicePricingNeeded, writeModelServicePrices }

/**
 * The model service's published prices, kept as this organisation's default
 * estimate (`provider-default` pricing profiles), so an estimated cost is
 * never $0.00 just because nobody typed a rate in (plan §10.12).
 *
 * An owner's own price always wins (`findActivePricingProfile`), and a model
 * the owner has priced exactly is left alone here: the active-row index allows
 * one price per model pattern, and theirs is the one that stands. When they
 * delete it, the next refresh restores the published price.
 */

export type ModelServicePricingDeps = {
  config: Pick<ModelConfig, 'apiKey' | 'baseUrl'>
  ledgerIdentity: LedgerIdentityService | null
  ledgerPublicUrl?: string
  fetchImpl?: Parameters<typeof listLedgerModelServicePrices>[0]['fetchImpl']
  prisma: PrismaClient
}

export type ModelServicePricingSyncResult = ModelServicePricingWriteResult & {
  /** Past usage that had no estimate and now has one. */
  repricedEvents: number
}

/** Read the published prices as the acting owner, write them, value past usage. */
export const syncModelServicePricing = async (
  deps: ModelServicePricingDeps,
  actorContext: AuthorizedActionContext,
): Promise<ModelServicePricingSyncResult> => {
  const organizationId = actorContext.tenant.organizationId
  const prices = await listLedgerModelServicePrices({
    config: deps.config,
    ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
    ...(deps.ledgerPublicUrl ? { ledgerPublicUrl: deps.ledgerPublicUrl } : {}),
    requestHeaders: await ledgerAgentModelCatalogRequestHeaders({
      actorContext,
      ledgerIdentity: deps.ledgerIdentity,
    }),
  })
  const written = await writeModelServicePrices(deps.prisma, organizationId, prices)
  const repriced = await recomputeTokenLedgerCosts(deps.prisma, organizationId)
  return { ...written, repricedEvents: repriced.updatedEvents }
}

/**
 * The refresh an owner's usage read runs first when it is needed. Never fails
 * the read: without the model service the page still shows what is known,
 * and says how much has no price.
 */
export const ensureModelServicePricing = async (
  deps: ModelServicePricingDeps,
  actorContext: AuthorizedActionContext,
): Promise<void> => {
  try {
    if (await modelServicePricingNeeded(deps.prisma, actorContext.tenant.organizationId)) {
      await syncModelServicePricing(deps, actorContext)
    }
  } catch (error) {
    console.warn('[pricing] could not refresh the model service prices', {
      error: error instanceof Error ? error.message : String(error),
      organizationId: actorContext.tenant.organizationId,
    })
  }
}
