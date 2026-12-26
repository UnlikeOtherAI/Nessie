import { Prisma, type PrismaClient } from '@prisma/client'
import { recomputeTokenLedgerCosts } from '@nessie/runtime'

import type { LedgerModelServicePrice } from './ledger-agent-model-catalog.js'

/**
 * Shared published-price writer for `model_pricing_profiles`.
 *
 * Used by both API routes (when an owner opens Usage or clicks sync) and the
 * worker (when a Ledger run resolves metadata for a model whose organization
 * has no pricing profile yet), so no organization logs $0.00 for real spend
 * simply because nobody opened the Usage page after a new model launched.
 */

export type ModelServicePricingWriteResult = {
  /** Models the model service publishes a usable token price for. */
  publishedModels: number
  added: number
  updated: number
  /** Published models left alone because the owner priced them. */
  ownerPriced: number
}

/**
 * An owner's price and the model service's published price are two writers of
 * one table, and a partial unique index allows one active row per
 * (organisation, provider, model pattern). Both take this lock first, so an
 * owner saving a price while the published prices are refreshed never races
 * into that index.
 */
export const lockModelPricing = (
  tx: Pick<PrismaClient, '$queryRaw'>,
  organizationId: string,
): Prisma.PrismaPromise<unknown> => tx.$queryRaw(Prisma.sql`
  SELECT 1
  FROM (
    SELECT pg_advisory_xact_lock(hashtextextended(${`model-pricing:${organizationId}`}, 0))
  ) AS acquired
`)

// Rates are stored as NUMERIC(20, 8). A published rate is rounded to that
// precision before it is compared or written, or a rate with more digits would
// never match what was stored and every refresh would replace it.
const storedPrecision = (rate: number | null): number | null =>
  rate === null ? null : Math.round(rate * 1e8) / 1e8

const sameRate = (stored: Prisma.Decimal | null, published: number | null): boolean =>
  stored === null ? published === null : published !== null && stored.toNumber() === published

/**
 * Write the published prices as the organisation's `provider-default`
 * profiles: add the new, replace the changed, leave the unchanged and the
 * owner-priced. Serialised with the owner's own writes on one advisory lock.
 */
export const writeModelServicePrices = async (
  prisma: PrismaClient,
  organizationId: string,
  prices: readonly LedgerModelServicePrice[],
  now: Date = new Date(),
): Promise<ModelServicePricingWriteResult> =>
  prisma.$transaction(async (tx) => {
    await lockModelPricing(tx, organizationId)
    const active = await tx.modelPricingProfile.findMany({
      where: { effectiveTo: null, organizationId },
      select: {
        cacheReadPerMillion: true,
        cachedInputPerMillion: true,
        id: true,
        inputPerMillion: true,
        modelPattern: true,
        outputPerMillion: true,
        provider: true,
        source: true,
      },
    })
    const activeByPattern = new Map(active.map((row) => [`${row.provider}\u0000${row.modelPattern}`, row]))
    const result: ModelServicePricingWriteResult = {
      added: 0,
      ownerPriced: 0,
      publishedModels: prices.length,
      updated: 0,
    }

    for (const published of prices) {
      const price = {
        ...published,
        cachedInputPerMillion: storedPrecision(published.cachedInputPerMillion),
        inputPerMillion: storedPrecision(published.inputPerMillion),
        outputPerMillion: storedPrecision(published.outputPerMillion),
      }
      const existing = activeByPattern.get(`${price.provider}\u0000${price.model}`)
      if (existing && existing.source !== 'provider_default') {
        result.ownerPriced += 1
        continue
      }
      if (
        existing
        && sameRate(existing.inputPerMillion, price.inputPerMillion)
        && sameRate(existing.outputPerMillion, price.outputPerMillion)
        && sameRate(existing.cachedInputPerMillion, price.cachedInputPerMillion)
      ) {
        continue
      }
      if (existing) {
        await tx.modelPricingProfile.update({ where: { id: existing.id }, data: { effectiveTo: now } })
        result.updated += 1
      } else {
        result.added += 1
      }
      await tx.modelPricingProfile.create({
        data: {
          // A published cached-input price is the price of reused input, which
          // the ledger records as either cached-input or cache-read tokens.
          cacheReadPerMillion: price.cachedInputPerMillion,
          cachedInputPerMillion: price.cachedInputPerMillion,
          currency: 'USD',
          effectiveFrom: now,
          inputPerMillion: price.inputPerMillion,
          modelPattern: price.model,
          organizationId,
          outputPerMillion: price.outputPerMillion,
          provider: price.provider,
          source: 'provider_default',
        },
      })
    }
    return result
  })

// Recent enough to be about models in use, short enough to stay a cheap read.
const RECENT_UNPRICED_WINDOW_MS = 31 * 24 * 60 * 60 * 1000

/**
 * Whether reading usage should first refresh the published prices: the
 * organisation has none yet, or recent usage it paid for has no price at all —
 * neither the owner's nor a published one — which is a model the last refresh
 * did not know about.
 */
export const modelServicePricingNeeded = async (
  prisma: PrismaClient,
  organizationId: string,
  now: Date = new Date(),
): Promise<boolean> => {
  const published = await prisma.modelPricingProfile.count({
    where: { effectiveTo: null, organizationId, source: 'provider_default' },
  })
  if (published === 0) return true
  const since = new Date(now.getTime() - RECENT_UNPRICED_WINDOW_MS)
  const unpriced = await prisma.$queryRaw<Array<{ found: number }>>(Prisma.sql`
    SELECT 1 AS found
    FROM token_ledger_events e
    WHERE e.organization_id = ${organizationId}::uuid
      AND e.billing_source = 'ledger'
      AND e.estimated_cost_amount IS NULL
      AND e.occurred_at >= ${since}
      AND NOT EXISTS (
        SELECT 1 FROM model_pricing_profiles p
        WHERE p.organization_id = e.organization_id
          AND p.provider = e.provider
          AND p.model_pattern IN (e.model, '*')
          AND (p.effective_to IS NULL OR p.effective_to > ${now})
      )
    LIMIT 1
  `)
  return unpriced.length > 0
}

/**
 * Seed one published Ledger model price for an organization if it does not yet
 * have an active profile for `(provider, model)`, then value any still-null
 * Ledger usage rows for that organization. Never overwrites owner prices and
 * never fails the caller.
 */
export const ensurePublishedModelPriceForOrg = async (
  prisma: PrismaClient,
  organizationId: string,
  price: LedgerModelServicePrice,
): Promise<boolean> => {
  const existing = await prisma.modelPricingProfile.findFirst({
    where: {
      organizationId,
      provider: price.provider,
      OR: [{ modelPattern: price.model }, { modelPattern: '*' }],
      AND: [{ OR: [{ effectiveTo: null }, { effectiveTo: { gt: new Date() } }] }],
    },
    select: { id: true },
  })
  if (existing) return false
  const written = await writeModelServicePrices(prisma, organizationId, [price])
  if (written.added > 0 || written.updated > 0) {
    await recomputeTokenLedgerCosts(prisma, organizationId)
    return true
  }
  return false
}
