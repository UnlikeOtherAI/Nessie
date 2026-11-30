import { Prisma } from '@prisma/client'
import { normalizeAdvertisingArguments } from './advertising-arguments.js'
import { publicAdvertisingCreative } from './advertising-assets.js'
import { advertisingTimestamp } from './advertising-receipt.js'

type Fields = Record<string, unknown>

export const needsAdvertisingCreative = (name: string) => name === 'adgoes_deploy_paused_ad' || name === 'adgoes_ad_review'
export const needsAdvertisingReview = (name: string, args: Fields) => needsAdvertisingCreative(name) ||
  name === 'adgoes_asset_upload_begin' || (name === 'adgoes_ad_create' || name === 'adgoes_creative_update') && args.creativeAssetId != null
const object = (value: unknown): value is Fields => Boolean(value && typeof value === 'object' && !Array.isArray(value))

/** Use the controller's effective per-ad targeting, including a replacement's own targeting revision. */
export function advertisingCreativeReview(name: string, args: Fields, ad: Fields | null): Fields | null {
  ad = publicAdvertisingCreative(ad)
  const deploy = name === 'adgoes_deploy_paused_ad'
  if (!ad || ad.creativeAssetId != null && !ad.creativeAsset || !ad.id || ad.id !== args.adId || typeof ad.platform !== 'string' ||
      advertisingTimestamp(ad.updatedAt) !== advertisingTimestamp(deploy ? args.expectedAdUpdatedAt : args.expectedUpdatedAt)) return null
  const amazon = ad.platform.toLowerCase() === 'amazon'
  const targetingRequired = deploy || amazon && args.decision === 'APPROVED' || args.expectedTargetingUpdatedAt !== undefined
  if (targetingRequired && (ad.targetingStatus !== 'APPROVED' || !object(ad.effectiveTargeting) ||
      advertisingTimestamp(ad.targetingUpdatedAt) !== advertisingTimestamp(args.expectedTargetingUpdatedAt))) return null
  if (amazon && targetingRequired) {
    const listing = (ad.effectiveTargeting as Fields).amazon
    if (!object(listing) || !['SKU', 'ASIN'].includes(String(listing.productIdType)) || !listing.productId ||
        typeof listing.bid !== 'number' || !Number.isFinite(listing.bid) || listing.bid <= 0 || !object(listing.target) ||
        !(listing.target.kind === 'keyword' && typeof listing.target.keyword === 'string' && listing.target.keyword.trim() &&
          ['EXACT', 'PHRASE', 'BROAD'].includes(String(listing.target.matchType)) ||
          listing.target.kind === 'product' && typeof listing.target.asin === 'string' && listing.target.asin.trim())) return null
  }

  const creative = Object.fromEntries(['id', 'updatedAt', 'platform', 'country_code', 'language', 'headlines',
    'descriptions', 'landing_page_url', 'image_url', 'intro_text', 'post_title', 'creativeAssetId'].filter(key => key in ad).map(key => [key, ad[key]]))
  const review: Fields = { advertisingCreative: creative }
  if (ad.creativeAsset) review.advertisingAsset = ad.creativeAsset
  if (targetingRequired) review.advertisingTargeting = { revision: ad.targetingUpdatedAt, criteria: ad.effectiveTargeting }
  if (deploy) {
    const days = Math.ceil((advertisingTimestamp(args.endAt) - advertisingTimestamp(args.startAt)) / 86_400_000)
    if (ad.status !== 'APPROVED' || args.platform !== ad.platform.toLowerCase() ||
        !Number.isSafeInteger(days) || days < 1 || typeof args.dailyBudget !== 'number' || args.dailyBudget <= 0) return null
    const maximum = new Prisma.Decimal(args.dailyBudget).mul(days).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
    if (maximum.lte(0) || !Number.isSafeInteger(maximum.mul(100).toNumber())) return null
    review.advertisingMaximum = maximum.toNumber()
    review.advertisingStatus = 'PAUSED'
  }
  return normalizeAdvertisingArguments(review)
}
