import { averageDailyPlatform, needsAverageBudgetTerms, verifiedAverageBudgetTerms } from './advertising-budget.js'
import { Prisma } from '@prisma/client'

type Args = Record<string, unknown>

const record = (value: unknown): value is Args => value !== null && typeof value === 'object' && !Array.isArray(value)

/** AdGoes returns one JSON text block over MCP, or equivalent structured content. */
export function advertisingResult(output: string): unknown {
  try {
    let data: unknown = JSON.parse(output)
    if (Array.isArray(data) && data.length === 1 && data[0]?.type === 'text' && typeof data[0].text === 'string') {
      data = JSON.parse(data[0].text)
    }
    return data
  } catch { return null }
}

export function advertisingReceipt(output: string): Args | null {
  const data = advertisingResult(output)
  return record(data) ? data : null
}

export const requiresAdvertisingReceipt = (name: string, args: Args) =>
  name === 'adgoes_deployment_update_budget' || name === 'adgoes_deployment_set_status' && args.status === 'ACTIVE'

export const advertisingTimestamp = (value: unknown) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/u.test(value)
  ? Date.parse(value) : NaN

const amount = (value: unknown) =>
  (typeof value === 'number' && Number.isFinite(value) || typeof value === 'string' && /^\d+(?:\.\d+)?$/u.test(value))
    ? new Prisma.Decimal(value) : null

/** Average-daily receipts expose only a local reservation. A provider maximum would misstate the terms. */
export function advertisingReservation(platform: unknown, receipt: Args) {
  if (!averageDailyPlatform(platform)) {
    const maximum = amount(receipt.maximum_amount)
    if (!maximum || receipt.local_reservation_amount === undefined) return maximum
    return amount(receipt.local_reservation_amount)?.eq(maximum) ? maximum : null
  }
  if (receipt.budget_mode !== 'PROVIDER_AVERAGE_DAILY' || receipt.maximum_amount !== null) return null
  return amount(receipt.local_reservation_amount)
}

/** The receipt read used the exact signed project/campaign/ad. Pin its account, revision, schedule and reservation. */
export function advertisingReceiptMatches(name: string, args: Args, receipt: Args | null) {
  if (!receipt || receipt.superseded_by_id || receipt.status !== 'PAUSED' ||
      ![args.projectId, args.campaignId, args.adId, args.accountId].every(id => typeof id === 'string' && id.length > 0) ||
      receipt.variant_id !== args.adId ||
      typeof args.platform !== 'string' || args.platform.toUpperCase() !== receipt.platform ||
      args.accountId !== receipt.account_id || args.expectedCurrency !== receipt.currency ||
      args.expectedTimeZone !== receipt.time_zone ||
      advertisingTimestamp(args.expectedUpdatedAt) !== advertisingTimestamp(receipt.updated_at) ||
      advertisingTimestamp(args.expectedStartAt) !== advertisingTimestamp(receipt.start_at) ||
      advertisingTimestamp(args.expectedEndAt) !== advertisingTimestamp(receipt.end_at)) return false
  const days = receipt.billing_days
  const currentDaily = amount(receipt.daily_budget), currentMax = advertisingReservation(args.platform, receipt)
  const average = needsAverageBudgetTerms(name, args)
  const policy = average ? verifiedAverageBudgetTerms(name, args, args.expectedBudgetTerms) : null
  if (average && (!policy || policy.providerCampaignId !== receipt.campaign_id ||
      !currentDaily?.eq(policy.currentDailyBudget))) return false
  const requested = average ? policy?.localReservationAmount : args.expectedMaximumAmount
  const expectedMax = typeof requested === 'number' ? amount(requested) : null
  if (typeof days !== 'number' || !Number.isSafeInteger(days) || days < 1 ||
      advertisingTimestamp(receipt.end_at) <= advertisingTimestamp(receipt.start_at) ||
      !currentDaily?.gt(0) || !currentMax?.gt(0) || !expectedMax?.gt(0) ||
      !currentMax.eq(currentDaily.mul(days).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP))) return false
  if (name === 'adgoes_deployment_set_status') {
    return args.status === 'ACTIVE' && typeof args.expectedDailyBudget === 'number' &&
      currentDaily.eq(args.expectedDailyBudget) && expectedMax.eq(currentMax)
  }
  return name === 'adgoes_deployment_update_budget' && typeof args.dailyBudget === 'number' &&
    expectedMax.eq(new Prisma.Decimal(args.dailyBudget).mul(days).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP))
}

export const advertisingDeploymentWrite = (name: string) => [
  'adgoes_deploy_paused_ad', 'adgoes_deployment_set_status', 'adgoes_deployment_update_budget', 'adgoes_deployment_refresh',
].includes(name)

export function completeDeploymentReceipt(name: string, args: Args, receipt: Args | null) {
  if (!receipt || receipt.superseded_by_id ||
      receipt.variant_id !== args.adId || receipt.account_id !== args.accountId ||
      typeof args.platform !== 'string' || args.platform.toUpperCase() !== receipt.platform ||
      ![receipt.campaign_id, receipt.external_ad_id].every(value => typeof value === 'string' && value.trim()) ||
      !Number.isFinite(advertisingTimestamp(receipt.updated_at))) return false
  const validGroup = args.platform === 'linkedin' ? receipt.ad_set_id === null
    : typeof receipt.ad_set_id === 'string' && Boolean(receipt.ad_set_id.trim())
  if (!validGroup || !['ACTIVE', 'PAUSED'].includes(String(receipt.status))) return false
  if (name === 'adgoes_deployment_refresh') return true
  if (name === 'adgoes_deployment_set_status' && receipt.status !== args.status) return false
  if (name === 'adgoes_deployment_set_status' && args.status === 'PAUSED') return true
  const deploy = name === 'adgoes_deploy_paused_ad'
  if ((deploy || name === 'adgoes_deployment_update_budget') && receipt.status !== 'PAUSED') return false
  if (receipt.currency !== args.expectedCurrency || receipt.time_zone !== args.expectedTimeZone ||
      advertisingTimestamp(receipt.start_at) !== advertisingTimestamp(deploy ? args.startAt : args.expectedStartAt) ||
      advertisingTimestamp(receipt.end_at) !== advertisingTimestamp(deploy ? args.endAt : args.expectedEndAt)) {
    return false
  }
  const days = receipt.billing_days
  const daily = amount(name === 'adgoes_deployment_set_status' ? args.expectedDailyBudget : args.dailyBudget)
  const stored = amount(receipt.daily_budget), cap = advertisingReservation(args.platform, receipt)
  if (typeof days !== 'number' || !Number.isSafeInteger(days) || days < 1 ||
      advertisingTimestamp(receipt.end_at) <= advertisingTimestamp(receipt.start_at) || !daily?.gt(0) ||
      !stored?.eq(daily) || !cap?.gt(0)) return false
  const calculated = daily.mul(days).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
  if (deploy) return typeof args.expectedReservationAmount === 'number' && cap.eq(args.expectedReservationAmount) && cap.eq(calculated) &&
    (args.platform !== 'meta' || Boolean(receipt.creative_id)) && (args.platform !== 'amazon' || Boolean(receipt.target_id)) &&
    advertisingTimestamp(receipt.ad_revision) === advertisingTimestamp(args.expectedAdUpdatedAt) &&
    advertisingTimestamp(receipt.targeting_revision) === advertisingTimestamp(args.expectedTargetingUpdatedAt)
  const policy = needsAverageBudgetTerms(name, args)
    ? verifiedAverageBudgetTerms(name, args, args.expectedBudgetTerms) : null
  const maximum = policy ? policy.localReservationAmount : args.expectedMaximumAmount
  return typeof maximum === 'number' && cap.eq(maximum) && (!policy || policy.providerCampaignId === receipt.campaign_id) &&
    (name !== 'adgoes_deployment_update_budget' || cap.eq(calculated))
}
