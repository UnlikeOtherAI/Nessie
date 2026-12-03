import { advertisingBudgetReviewAgain, averageDailyPlatform, needsAverageBudgetTerms } from './advertising-budget.js'
import { campaignReviewAgain, campaignRevisionEdit } from './advertising-campaign.js'
import { normalizeAdvertisingArguments } from './advertising-arguments.js'
import { publicAdvertisingCreative } from './advertising-assets.js'
import { advertisingTimestamp } from './advertising-receipt.js'
import { advertisingDeploymentReservation, advertisingSchedule } from './advertising-schedule.js'

type Fields = Record<string, unknown>

/** The end instant is exclusive. The last serving day is the local date immediately before it. */
export function advertisingDeliveryDates(args: Fields, scheduleTimeZone: unknown): Fields {
  if (!averageDailyPlatform(args.platform)) return {}
  const schedule = advertisingSchedule(args.expectedStartAt ?? args.startAt,
    args.expectedEndAt ?? args.endAt, scheduleTimeZone)
  return schedule ? { advertisingDeliveryDates: schedule.range } : {}
}

export const needsAdvertisingCreative = (name: string) => name === 'adgoes_deploy_paused_ad' || name === 'adgoes_ad_review'
export function advertisingReviewFailure(name: string, args: Fields) {
  if (campaignRevisionEdit(name)) return campaignReviewAgain
  return needsAverageBudgetTerms(name, args) ? advertisingBudgetReviewAgain
    : 'The client, creative, targeting or asset details could not be verified for this approval. Read their current state and try again.'
}
export function bindAdvertisingReservation(args: Fields, review: Fields | null | undefined, continuation: boolean) {
  const amount = review?.advertisingReservation ?? review?.advertisingMaximum
  const mustMatch = continuation || args.expectedReservationAmount !== undefined
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0 ||
      mustMatch && args.expectedReservationAmount !== amount) return null
  return normalizeAdvertisingArguments({ ...args, expectedReservationAmount: amount }, 'adgoes_deploy_paused_ad')
}

export const needsAdvertisingReview = (name: string, args: Fields) => needsAdvertisingCreative(name) ||
  name === 'adgoes_team_alert_acknowledge' || campaignRevisionEdit(name) ||
  name === 'adgoes_asset_upload_begin' || name === 'adgoes_platform_account_connect' || name === 'adgoes_targeting_approve' ||
  name === 'adgoes_replacement_targeting_approve' || needsAverageBudgetTerms(name, args) || (name === 'adgoes_ad_create' || name === 'adgoes_creative_update') && args.creativeAssetId != null
const object = (value: unknown): value is Fields => Boolean(value && typeof value === 'object' && !Array.isArray(value))

/** Use the controller's effective per-ad targeting, including a replacement's own targeting revision. */
export function advertisingCreativeReview(name: string, args: Fields, ad: Fields | null,
  scheduleTimeZone?: unknown): Fields | null {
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
    const reservation = advertisingDeploymentReservation(args, scheduleTimeZone)
    if (ad.status !== 'APPROVED' || args.platform !== ad.platform.toLowerCase() || !reservation) return null
    const expected = args.expectedReservationAmount
    if (expected !== undefined && expected !== reservation.amount) return null
    if (averageDailyPlatform(args.platform)) {
      review.advertisingReservation = reservation.amount
      review.advertisingDeliveryDates = reservation.range
    } else review.advertisingMaximum = reservation.amount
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
