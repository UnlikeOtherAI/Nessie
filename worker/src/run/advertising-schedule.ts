import { advertisingTimestamp } from './advertising-receipt.js'
import { Prisma } from '@prisma/client'

export function reviewedAdvertisingAccount(rows: unknown, args: Record<string, unknown>) {
  return Array.isArray(rows) ? rows.find(account => account && typeof account.platform === 'string' &&
    account.platform.toLowerCase() === args.platform && account.accountId === args.accountId &&
    account.currency === args.expectedCurrency && account.timeZone === args.expectedTimeZone) : null
}

/** The provider bills each local calendar day touched by [start, end), including partial days. */
export function advertisingSchedule(startAt: unknown, endAt: unknown, timeZone: unknown) {
  const start = advertisingTimestamp(startAt), end = advertisingTimestamp(endAt)
  if (typeof timeZone !== 'string' || !timeZone || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null
  try {
    const date = new Intl.DateTimeFormat('en-CA', {
      timeZone, calendar: 'iso8601', numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit',
    })
    const first = date.format(start), last = date.format(end - 1)
    const billingDays = 1 + (Date.parse(last + 'T00:00:00Z') - Date.parse(first + 'T00:00:00Z')) / 86_400_000
    if (!Number.isSafeInteger(billingDays) || billingDays < 1) return null
    return { billingDays, range: first + ' – ' + last + ' (' + timeZone + ')' }
  } catch { return null }
}

export function advertisingDeploymentReservation(args: Record<string, unknown>, timeZone: unknown) {
  const schedule = advertisingSchedule(args.startAt, args.endAt, timeZone)
  if (!schedule || typeof args.dailyBudget !== 'number' || !Number.isFinite(args.dailyBudget) || args.dailyBudget <= 0) return null
  const amount = new Prisma.Decimal(args.dailyBudget).mul(schedule.billingDays)
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
  if (amount.lte(0) || !Number.isSafeInteger(amount.mul(100).toNumber())) return null
  return { ...schedule, amount: amount.toNumber() }
}
