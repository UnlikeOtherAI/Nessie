import { code as currencyCode, codes as currencyCodes } from 'currency-codes'
import { z } from 'zod'

export const clientCurrencies = currencyCodes()
export const ClientCurrencySchema = z.string().refine((value) =>
  value === value.toUpperCase() && currencyCode(value) !== undefined, 'Unsupported ISO 4217 currency')
/** CRM currency values are exact decimals, never binary floats or rounded values. */
export const ClientMoneySchema = z.object({
  amount: z.string().max(100).regex(/^-?(0|[1-9]\d*)(\.\d{1,4})?$/),
  currency: ClientCurrencySchema,
}).strict()
export const ClientPersonalNameSchema = z.object({
  first: z.string().max(120).optional(), last: z.string().max(120).optional(), full: z.string().max(250).optional(),
}).passthrough().refine((value) => Boolean(value.first || value.last || value.full), 'A name is required')
export const ClientAddressSchema = z.object({
  line1: z.string().max(200).optional(), line2: z.string().max(200).optional(),
  city: z.string().max(120).optional(), region: z.string().max(120).optional(), postal: z.string().max(32).optional(),
  country: z.string().regex(/^[A-Z]{2}$/).optional(),
  lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional(),
}).passthrough()
export const ClientObservationPeriodSchema = z.object({
  periodStart: z.string().date(), periodEnd: z.string().date(), observedOn: z.string().date(),
}).refine((value) => value.periodStart <= value.periodEnd, 'Period end precedes its start')
export type ClientMoney = z.infer<typeof ClientMoneySchema>
export type ClientAddress = z.infer<typeof ClientAddressSchema>
export type ClientPersonalName = z.infer<typeof ClientPersonalNameSchema>
