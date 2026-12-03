import { z } from 'zod'
import { isDeepStrictEqual } from 'node:util'
import { advertisingPolicySource } from '@nessie/schemas'

type Fields = Record<string, unknown>
const money = z.number().finite().positive()
const text = z.string().min(1)
const time = z.string().datetime({ offset: true })
const terms = z.object({
  version: z.literal(1), mode: z.literal('PROVIDER_AVERAGE_DAILY'),
  policyId: z.enum(['AMAZON_SP_DAILY_V1', 'MICROSOFT_SEARCH_DAILY_STANDARD_V1']),
  sourceUrl: z.string().url().startsWith('https://'), platform: z.enum(['amazon', 'microsoft']),
  accountId: text, providerCampaignId: text, receiptRevision: time, currentDailyBudget: money, dailyBudget: money,
  currency: z.string().regex(/^[A-Z]{3}$/u), timeZone: text, startAt: time, endAt: time,
  overdelivery: z.object({ basis: z.enum(['UNUSED_DAILY_BUDGET', 'VARIABLE_DAILY_TRAFFIC']),
    maximumAdditionalPercent: z.union([z.literal(25), z.literal(100), z.null()]) }).strict(),
  billingPeriod: z.literal('CALENDAR_MONTH'),
  aggregateRule: z.enum(['AVERAGE_DAILY_TIMES_DAYS_IN_MONTH', 'CALENDAR_MONTH_DAYS_RECALCULATED_ON_EDIT']),
  verifiedBillingPeriodLimit: z.number().finite().nonnegative().nullable(), providerFlightHardCap: z.null(),
  localReservationAmount: money,
}).strict()

export const averageDailyPlatform = (platform: unknown) => platform === 'amazon' || platform === 'microsoft'
export const needsAverageBudgetTerms = (name: string, args: Fields) => averageDailyPlatform(args.platform) &&
  (name === 'adgoes_deployment_update_budget' || name === 'adgoes_deployment_set_status' && args.status === 'ACTIVE')

export const advertisingBudgetReviewAgain =
  'The approved budget terms could not be confirmed. Read the current receipt and provider terms, then ask the original requester to review a new approval before retrying.'

export function budgetTermsConflict(content: readonly unknown[]) {
  return content.some(part => part && typeof part === 'object' && 'type' in part && part.type === 'text' &&
    'text' in part && typeof part.text === 'string' && [
    'Review the current provider budget policy, possible overdelivery and reservation',
    'Provider account, budget or schedule differs from the selected receipt',
    'The current provider budget policy could not be verified',
    'Confirm the exact current daily budget', 'Confirm the exact schedule and maximum budget amount',
    'Review the current receipt',
  ].includes(part.text))
}

export function verifiedAverageBudgetTerms(name: string, args: Fields, observed: unknown) {
  const parsed = terms.safeParse(observed)
  if (!parsed.success || !isDeepStrictEqual(parsed.data, args.expectedBudgetTerms) ||
      args.expectedMaximumAmount !== undefined || !needsAverageBudgetTerms(name, args)) return null
  const t = parsed.data
  const amazon = t.platform === 'amazon'
  if (!advertisingPolicySource(t.platform, t.policyId, t.sourceUrl) ||
      t.overdelivery.basis !== (amazon ? 'UNUSED_DAILY_BUDGET' : 'VARIABLE_DAILY_TRAFFIC') ||
      t.aggregateRule !== (amazon ? 'AVERAGE_DAILY_TIMES_DAYS_IN_MONTH' : 'CALENDAR_MONTH_DAYS_RECALCULATED_ON_EDIT') ||
      (amazon ? t.overdelivery.maximumAdditionalPercent === null : t.overdelivery.maximumAdditionalPercent !== null) ||
      t.platform !== args.platform || t.accountId !== args.accountId || t.currency !== args.expectedCurrency ||
      t.timeZone !== args.expectedTimeZone || t.receiptRevision !== args.expectedUpdatedAt ||
      t.startAt !== args.expectedStartAt || t.endAt !== args.expectedEndAt ||
      t.dailyBudget !== (name === 'adgoes_deployment_set_status' ? args.expectedDailyBudget : args.dailyBudget) ||
      name === 'adgoes_deployment_set_status' && t.currentDailyBudget !== t.dailyBudget) return null
  return t
}
