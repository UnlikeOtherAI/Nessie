import { z } from 'zod'
import { FinanceCurrencySchema, FinanceMoneySchema } from './finance-money.js'
import { FinanceNativeRuleDateSchema } from './finance-native-rules.js'

const uuid = z.string().uuid()
const date = FinanceNativeRuleDateSchema.refine(value => value >= '0001-01-01')
const revision = z.number().int().min(0).max(2_147_483_647)
const currency = FinanceCurrencySchema
export const FinanceReportingTimezoneSchema = z.enum(['UTC', 'Europe/London', 'Europe/Prague'])
export const FINANCE_YEAR_MONTH_LENGTHS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const
export const FinanceReportingSettingsSchema = z.object({
  currency: currency.nullable(),
  timezone: FinanceReportingTimezoneSchema,
  yearStartMonth: z.number().int().min(1).max(12),
  yearStartDay: z.number().int().min(1).max(31),
}).strict().refine(settings => settings.yearStartDay <= (FINANCE_YEAR_MONTH_LENGTHS[settings.yearStartMonth - 1] ?? 0),
  { path: ['yearStartDay'], message: 'The financial year start must exist every year' })

export const FinanceExchangeRateValueSchema = z.string().trim().max(23)
  .regex(/^(0|[1-9][0-9]{0,9})(\.[0-9]{1,12})?$/)
  .refine(value => /[1-9]/.test(value), 'Exchange rate must be positive')
  .transform(value => value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value)

const rateKey = z.object({ from: currency, to: currency, date }).strict()
const rateDetails = rateKey.extend({ rate: FinanceExchangeRateValueSchema, source: z.string().trim().min(1).max(240) })
const directed = (pair: { from: string; to: string }) => pair.from !== pair.to
export const FinanceExchangeRateSchema = rateDetails.extend({
  id: uuid, revision: revision.min(1), supersedesId: uuid.nullable(), recordedAt: z.string().datetime(),
}).strict().refine(directed)
export type FinanceExchangeRate = z.infer<typeof FinanceExchangeRateSchema>

export const FinanceReportingRequestSchema = z.object({
  key: uuid,
  command: z.discriminatedUnion('action', [
    z.object({ action: z.literal('settings'), expectedRevision: revision, settings: FinanceReportingSettingsSchema }).strict(),
    rateDetails.extend({ action: z.literal('rate'), expectedRateId: uuid.nullable() }).strict(),
  ]).refine(command => command.action !== 'rate' || directed(command)),
}).strict()
export type FinanceReportingCommand = z.infer<typeof FinanceReportingRequestSchema>['command']

export const FINANCE_EXCHANGE_RATE_PAGE_SIZE = 25
export const FinanceReportingQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  from: currency.optional(), to: currency.optional(), date: date.optional(),
}).strict()
export type FinanceReportingQuery = z.infer<typeof FinanceReportingQuerySchema>

const scope = z.object({ organizationId: uuid, teamId: uuid }).strict()
const rateRow = z.object({ record: FinanceExchangeRateSchema, current: z.boolean() }).strict()
export const FinanceReportingPageSchema = scope.extend({
  settings: FinanceReportingSettingsSchema,
  settingsRevision: revision,
  canEdit: z.boolean(),
  page: z.number().int().positive(),
  total: z.number().int().nonnegative(),
  rates: z.array(rateRow).max(FINANCE_EXCHANGE_RATE_PAGE_SIZE),
}).strict()
export type FinanceReportingPage = z.infer<typeof FinanceReportingPageSchema>

export const FinanceConversionRequestSchema = z.object({ money: FinanceMoneySchema, to: currency, date }).strict()
export type FinanceConversionRequest = z.infer<typeof FinanceConversionRequestSchema>
export const FinanceConversionSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('same_currency'), money: FinanceMoneySchema }).strict(),
  z.object({ status: z.literal('converted'), money: FinanceMoneySchema, rate: FinanceExchangeRateSchema }).strict(),
  z.object({ status: z.literal('missing_rate') }).strict(),
  z.object({ status: z.literal('out_of_range') }).strict(),
])
export type FinanceConversion = z.infer<typeof FinanceConversionSchema>
export const FinanceConversionPreviewSchema = scope.extend({ conversion: FinanceConversionSchema }).strict()
