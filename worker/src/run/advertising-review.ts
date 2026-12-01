import { averageDailyPlatform, needsAverageBudgetTerms } from './advertising-budget.js'
import { Prisma } from '@prisma/client'
import { normalizeAdvertisingArguments } from './advertising-arguments.js'
import { publicAdvertisingCreative } from './advertising-assets.js'
import { advertisingTimestamp } from './advertising-receipt.js'

type Fields = Record<string, unknown>

/** The end instant is exclusive. The last serving day is the local date immediately before it. */
export function advertisingDeliveryDates(args: Fields, scheduleTimeZone: unknown): Fields {
  if (!averageDailyPlatform(args.platform) || typeof scheduleTimeZone !== 'string' || !scheduleTimeZone) return {}
  const start = advertisingTimestamp(args.expectedStartAt ?? args.startAt)
  const end = advertisingTimestamp(args.expectedEndAt ?? args.endAt)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return {}
  try {
    const date = new Intl.DateTimeFormat('en-CA', {
      timeZone: scheduleTimeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    })
    const range = date.format(start) + ' – ' + date.format(end - 1)
    return { advertisingDeliveryDates: range + ' (' + scheduleTimeZone + ')' }
  } catch { return {} }
}

export const needsAdvertisingCreative = (name: string) => name === 'adgoes_deploy_paused_ad' || name === 'adgoes_ad_review'
export const needsAdvertisingReview = (name: string, args: Fields) => needsAdvertisingCreative(name) ||
  name === 'adgoes_asset_upload_begin' || name === 'adgoes_platform_account_connect' || name === 'adgoes_targeting_approve' ||
  name === 'adgoes_replacement_targeting_approve' || needsAverageBudgetTerms(name, args) || (name === 'adgoes_ad_create' || name === 'adgoes_creative_update') && args.creativeAssetId != null
const object = (value: unknown): value is Fields => Boolean(value && typeof value === 'object' && !Array.isArray(value))

/** Use the controller's effective per-ad targeting, including a replacement's own targeting revision. */
export function advertisingCreativeReview(name: string, args: Fields, ad: Fields | null): Fields | null {
  ad = publicAdvertisingCreative(ad)
  const deploy = name === 'adgoes_deploy_paused_ad'
  const expectedRevision = deploy ? args.expectedAdUpdatedAt : args.expectedUpdatedAt
  if (!ad || ad.creativeAssetId != null && !ad.creativeAsset || !ad.id || ad.id !== args.adId || typeof ad.platform !== 'string' ||
      advertisingTimestamp(ad.updatedAt) !== advertisingTimestamp(expectedRevision)) return null
  const amazon = ad.platform.toLowerCase() === 'amazon'
  const targetingRequired = deploy || amazon && args.decision === 'APPROVED' || args.expectedTargetingUpdatedAt !== undefined
  if (targetingRequired && (ad.targetingStatus !== 'APPROVED' || !object(ad.effectiveTargeting) ||
      advertisingTimestamp(ad.targetingUpdatedAt) !== advertisingTimestamp(args.expectedTargetingUpdatedAt))) {
    return null
  }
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
  if (targetingRequired) {
    review.advertisingTargeting = { revision: ad.targetingUpdatedAt, criteria: ad.effectiveTargeting }
  }
  if (deploy) {
    const days = Math.ceil((advertisingTimestamp(args.endAt) - advertisingTimestamp(args.startAt)) / 86_400_000)
    if (ad.status !== 'APPROVED' || args.platform !== ad.platform.toLowerCase() ||
        !Number.isSafeInteger(days) || days < 1 || typeof args.dailyBudget !== 'number' || args.dailyBudget <= 0) return null
    const maximum = new Prisma.Decimal(args.dailyBudget).mul(days).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
    if (maximum.lte(0) || !Number.isSafeInteger(maximum.mul(100).toNumber())) return null
    if (averageDailyPlatform(args.platform)) review.advertisingReservation = maximum.toNumber()
    else review.advertisingMaximum = maximum.toNumber()
    review.advertisingStatus = 'PAUSED'
  }
  return normalizeAdvertisingArguments(review)
}

export function advertisingTargetingReview(name: string, args: Fields, row: Fields | null): Fields | null {
  if (!row) return null
  if (name === 'adgoes_replacement_targeting_approve') {
    if (typeof row.sourceAdId !== 'string' || !object(row.targeting) ||
        advertisingTimestamp(row.targetingUpdatedAt) !== advertisingTimestamp(args.expectedTargetingUpdatedAt)) {
      return null
    }
    return { advertisingTargeting: { sourceAdId: row.sourceAdId,
      revision: row.targetingUpdatedAt, criteria: row.targeting } }
  }
  if (row.campaign_id !== args.campaignId || typeof row.id !== 'string' || !object(row.global_defaults) ||
      !object(row.platform_overrides) ||
      advertisingTimestamp(row.updated_at) !== advertisingTimestamp(args.expectedUpdatedAt)) {
    return null
  }
  return { advertisingTargeting: { id: row.id, revision: row.updated_at, criteria: {
    global_defaults: row.global_defaults, platform_overrides: row.platform_overrides,
    country_overrides: row.country_overrides ?? {},
  } } }
}
