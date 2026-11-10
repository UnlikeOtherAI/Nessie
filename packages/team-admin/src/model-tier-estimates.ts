import {
  estimateModelTierYield,
  sortModelTiers,
  type EffectiveModelTier,
  type EffectiveModelTiers,
  type InstallationModelTiersValue,
  type ModelTier,
  type ModelTierEstimate,
  type ModelTierTokenPrice,
  type ModelTiersValue,
} from '@nessie/schemas'

import { modelPairKey } from './inference-model-availability.js'
import {
  LedgerAgentModelCatalogError,
  type LedgerModelServicePrice,
} from './ledger-agent-model-catalog.js'

/**
 * What credits buy on each level, worked out when it is asked for.
 *
 * Every level gets an estimate, whichever scope chose its model: the
 * installation's two numbers (the reference amount of credits, and how many
 * credits a US dollar of model cost consumes here) over the price the model
 * service (Ledger) publishes today for the level's model, through the one
 * pure `estimateModelTierYield`. Nothing here stores a price or an estimate,
 * and an organisation's own pricing profiles are not consulted: the estimate
 * is what the model service charges.
 *
 * Only the estimate's two integers and the reference amount ever leave the
 * server; the prices and the conversion do not.
 *
 * Plan: docs/plans/2026-10-05-agent-setup-modes.md → "Resolution". Billing
 * carve-out: docs/standards/customer-billing.md.
 */

/** Published token prices, keyed by `modelPairKey(provider, model)`. */
export type ModelTierPrices = ReadonlyMap<string, ModelTierTokenPrice>

/** Today's published prices; throws `LedgerAgentModelCatalogError` when they cannot be read. */
export type ModelTierPriceSource = () => Promise<ModelTierPrices>

/** The installation's two numbers an estimate needs. */
export type ModelTierEstimateBasis = Pick<InstallationModelTiersValue, 'creditsPerUsd' | 'referenceCredits'>

/** How long a process may hold the price list. Prices move; a minute is the most an estimate lags them. */
export const MODEL_TIER_PRICE_HOLD_MS = 60_000

export const modelTierPricesFrom = (prices: readonly LedgerModelServicePrice[]): ModelTierPrices =>
  new Map(prices.map((price) => [
    modelPairKey(price.provider, price.model),
    { inputPerMillion: price.inputPerMillion, outputPerMillion: price.outputPerMillion },
  ]))

/**
 * A holder for the price list, for one process: a read inside the hold is
 * answered from memory, and nothing is ever persisted. Created where the
 * routes are registered rather than at module scope, so its lifetime is the
 * server's. A failed read is not held — the next request asks again.
 *
 * The prices are the model service's published list for this deployment's
 * key, the same for every organisation, so one holder serves them all.
 */
export const createModelTierPriceHold = (options: { holdMs?: number; now?: () => number } = {}) => {
  const holdMs = options.holdMs ?? MODEL_TIER_PRICE_HOLD_MS
  const now = options.now ?? Date.now
  let held: { at: number; prices: ModelTierPrices } | null = null
  return async (read: () => Promise<readonly LedgerModelServicePrice[]>): Promise<ModelTierPrices> => {
    const at = now()
    if (held && at - held.at < holdMs) return held.prices
    const prices = modelTierPricesFrom(await read())
    held = { at, prices }
    return prices
  }
}

/**
 * The prices, when an estimate can use them. Not read at all without a
 * conversion or a level; a list that cannot be read leaves every estimate
 * out and never fails the read that asked.
 */
const pricesForEstimates = async (
  basis: ModelTierEstimateBasis | null,
  entries: readonly unknown[],
  prices: ModelTierPriceSource,
): Promise<ModelTierPrices | null> => {
  if (!basis || basis.creditsPerUsd === null || entries.length === 0) return null
  try {
    return await prices()
  } catch (error) {
    if (error instanceof LedgerAgentModelCatalogError) return null
    throw error
  }
}

/**
 * Each entry, in the order given, with what the reference amount buys on its
 * model today, or null. The one estimating step: simple-choice levels and the
 * model tier plan's offers both go through it.
 */
export const estimateModelPairs = async <Entry extends { model: string; provider: string }>(
  entries: readonly Entry[],
  basis: ModelTierEstimateBasis | null,
  prices: ModelTierPriceSource,
): Promise<Array<Entry & { estimate: ModelTierEstimate | null }>> => {
  const published = await pricesForEstimates(basis, entries, prices)
  return entries.map((entry) => ({
    ...entry,
    estimate: basis && published
      ? estimateModelTierYield({
        creditsPerUsd: basis.creditsPerUsd,
        price: published.get(modelPairKey(entry.provider, entry.model)) ?? null,
        referenceCredits: basis.referenceCredits,
      })
      : null,
  }))
}

/** Levels in order, each with what the reference amount buys on its model today, or null. */
export const estimateModelTiers = (
  tiers: readonly ModelTier[],
  basis: ModelTierEstimateBasis | null,
  prices: ModelTierPriceSource,
): Promise<EffectiveModelTier[]> => estimateModelPairs(sortModelTiers(tiers), basis, prices)

/**
 * What a person picking a model gets from the value in force.
 *
 * `enabled` / `tiers` keep their one meaning — the picker is restricted to the
 * levels only when switched on. `ladder` is the levels in force whether or not
 * it is, which is what Simple agent setup offers. Neither is filtered by
 * availability: the client intersects with its own already filtered options.
 * `referenceCredits` is the amount the estimates are stated for, so it is
 * null when no level has one.
 */
export const effectiveModelTiersFrom = async (
  value: ModelTiersValue | null,
  basis: ModelTierEstimateBasis | null,
  prices: ModelTierPriceSource,
): Promise<EffectiveModelTiers> => {
  const ladder = await estimateModelTiers(value?.tiers ?? [], basis, prices)
  return {
    enabled: value?.enabled ?? false,
    ladder,
    referenceCredits: basis && ladder.some((tier) => tier.estimate !== null) ? basis.referenceCredits : null,
    tiers: value?.enabled ? sortModelTiers(value.tiers) : [],
  }
}
