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

/** The receipt read used the exact signed project/campaign/ad. Pin its account, revision, schedule and reservation. */
export function advertisingReceiptMatches(name: string, args: Args, receipt: Args | null) {
  if (!receipt || receipt.status !== 'PAUSED' ||
      ![args.projectId, args.campaignId, args.adId, args.accountId].every(id => typeof id === 'string' && id.length > 0) ||
      receipt.variant_id !== args.adId ||
      typeof args.platform !== 'string' || args.platform.toUpperCase() !== receipt.platform ||
      args.accountId !== receipt.account_id || args.expectedCurrency !== receipt.currency ||
      args.expectedTimeZone !== receipt.time_zone || advertisingTimestamp(args.expectedUpdatedAt) !== advertisingTimestamp(receipt.updated_at) ||
      advertisingTimestamp(args.expectedStartAt) !== advertisingTimestamp(receipt.start_at) || advertisingTimestamp(args.expectedEndAt) !== advertisingTimestamp(receipt.end_at)) return false
  const days = Math.ceil((advertisingTimestamp(receipt.end_at) - advertisingTimestamp(receipt.start_at)) / 86_400_000)
  const currentDaily = amount(receipt.daily_budget), currentMax = amount(receipt.maximum_amount)
  const expectedMax = typeof args.expectedMaximumAmount === 'number' ? amount(args.expectedMaximumAmount) : null
  if (!Number.isSafeInteger(days) || days < 1 || days !== receipt.billing_days ||
      !currentDaily?.gt(0) || !currentMax?.gt(0) || !expectedMax?.gt(0)) return false
  if (name === 'adgoes_deployment_set_status') {
    return args.status === 'ACTIVE' && typeof args.expectedDailyBudget === 'number' &&
      currentDaily.eq(args.expectedDailyBudget) && expectedMax.eq(currentMax)
  }
  return name === 'adgoes_deployment_update_budget' && typeof args.dailyBudget === 'number' &&
    expectedMax.eq(new Prisma.Decimal(args.dailyBudget).mul(days).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP))
}

/** A controller may return a durable partial receipt with a successful JSON-RPC envelope. */
export function confirmedAdvertisingDeployment(name: string, args: Args, output: string) {
  if (!['adgoes_deploy_paused_ad', 'adgoes_deployment_set_status', 'adgoes_deployment_update_budget',
    'adgoes_deployment_refresh'].includes(name)) return true
  const receipt = advertisingReceipt(output)
  if (!receipt || receipt.variant_id !== args.adId || receipt.account_id !== args.accountId ||
      typeof args.platform !== 'string' || args.platform.toUpperCase() !== receipt.platform) return false
  if (name === 'adgoes_deployment_set_status') return (args.status === 'ACTIVE' || args.status === 'PAUSED') && receipt.status === args.status
  if (name === 'adgoes_deployment_refresh') return receipt.status === 'ACTIVE' || receipt.status === 'PAUSED'
  return receipt.status === 'PAUSED'
}
