import { z } from 'zod'
import { SmsCountryCode, SmsProviderError, smsProviderRequest } from './sms-provider-request.js'
import type { SmsProviderContext } from './sms-provider-request.js'

const Decimal = z.string().regex(/^\d+(?:\.\d+)?$/)
const price = z.object({ current_price: Decimal.nullable(), number_type: z.string() })
const numberPrices = z.object({
  iso_country: z.string().nullable(), price_unit: z.string().nullable(),
  phone_number_prices: z.array(price).nullable(),
})
const messagePrices = z.object({
  iso_country: z.string(), price_unit: z.string(),
  outbound_sms_prices: z.array(z.object({
    mcc: z.string(), mnc: z.string(), carrier: z.string(), prices: z.array(price),
  })),
  inbound_sms_prices: z.array(price),
})

/** Private provider input for the UOA quotation authority; NEVER a customer response. */
export type SmsProviderCost = {
  country: string; amount: string; currency: string; numberType: string
  direction: 'monthly' | 'inbound' | 'outbound'
  carrier: string | null; mcc: string | null; mnc: string | null
}
export const SmsFinalQuoteSchema = z.object({
  id: z.string().min(1), amount: Decimal, currency: z.string().regex(/^[A-Z]{3}$/),
  expiresAt: z.string().datetime(),
  organizationId: z.string().uuid(), country: SmsCountryCode, numberType: z.literal('mobile'),
  direction: z.enum(['monthly', 'inbound', 'outbound']),
  carrier: z.string().nullable(), mcc: z.string().nullable(), mnc: z.string().nullable(),
}).strict()
export type SmsFinalQuote = z.infer<typeof SmsFinalQuoteSchema>

/** UOA owns rating and FX. Absence of its supported SMS quotation contract fails closed. */
export type SmsQuoteAuthority = {
  quote(input: { organizationId: string; costs: readonly SmsProviderCost[] }): Promise<SmsFinalQuote[]>
  verify(input: { organizationId: string; quoteId: string; country: string;
    direction: 'monthly' | 'inbound' | 'outbound' }): Promise<SmsFinalQuote>
}

export const smsMonthlyCost = async (context: SmsProviderContext, country: string): Promise<SmsProviderCost> => {
  SmsCountryCode.parse(country)
  const parsed = numberPrices.safeParse(await smsProviderRequest(context, 'pricing',
    `/v1/PhoneNumbers/Countries/${country}`))
  if (!parsed.success || parsed.data.iso_country !== country || !parsed.data.price_unit) {
    throw new SmsProviderError('QUOTE_UNAVAILABLE')
  }
  const mobile = parsed.data.phone_number_prices?.filter((item) => item.number_type === 'mobile')
  if (mobile?.length !== 1 || mobile[0]?.current_price === null) throw new SmsProviderError('QUOTE_UNAVAILABLE')
  const selected = mobile[0]
  if (!selected?.current_price) throw new SmsProviderError('QUOTE_UNAVAILABLE')
  return { country, currency: parsed.data.price_unit.toUpperCase(), amount: selected.current_price,
    numberType: 'mobile', direction: 'monthly', carrier: null, mcc: null, mnc: null }
}

/** Keep each carrier/type separate. No implicit domestic or international flat rate. */
export const smsMessageCosts = async (context: SmsProviderContext, country: string): Promise<SmsProviderCost[]> => {
  SmsCountryCode.parse(country)
  const parsed = messagePrices.safeParse(await smsProviderRequest(context, 'pricing', `/v1/Messaging/Countries/${country}`))
  if (!parsed.success || parsed.data.iso_country !== country || !parsed.data.price_unit) {
    throw new SmsProviderError('QUOTE_UNAVAILABLE')
  }
  const currency = parsed.data.price_unit.toUpperCase()
  const result: SmsProviderCost[] = []
  for (const carrier of parsed.data.outbound_sms_prices) {
    for (const item of carrier.prices) {
      if (item.current_price === null) continue
      result.push({ country, currency, direction: 'outbound', numberType: item.number_type,
        carrier: carrier.carrier, mcc: carrier.mcc, mnc: carrier.mnc, amount: item.current_price })
    }
  }
  for (const item of parsed.data.inbound_sms_prices) {
    if (item.current_price === null) continue
    result.push({ country, currency, direction: 'inbound', numberType: item.number_type,
      carrier: null, mcc: null, mnc: null, amount: item.current_price })
  }
  if (result.length === 0) throw new SmsProviderError('QUOTE_UNAVAILABLE')
  return result
}

export const smsCustomerQuotes = async (input: {
  organizationId: string; country: string; provider: SmsProviderContext; authority: SmsQuoteAuthority | null
}): Promise<SmsFinalQuote[]> => {
  if (!input.authority) throw new SmsProviderError('QUOTE_AUTHORITY_UNAVAILABLE')
  const costs = await Promise.all([smsMonthlyCost(input.provider, input.country), smsMessageCosts(input.provider, input.country)])
  const quotes = await input.authority.quote({ organizationId: input.organizationId, costs: [costs[0], ...costs[1]] })
  return quotes.map((quote) => {
    const parsed = SmsFinalQuoteSchema.parse(quote)
    if (parsed.organizationId !== input.organizationId || parsed.country !== input.country
      || new Date(parsed.expiresAt) <= new Date()) throw new SmsProviderError('QUOTE_SCOPE_INVALID')
    const matches = [costs[0], ...costs[1]].some((cost) => cost.numberType === parsed.numberType
      && cost.direction === parsed.direction && cost.carrier === parsed.carrier
      && cost.mcc === parsed.mcc && cost.mnc === parsed.mnc)
    if (!matches) throw new SmsProviderError('QUOTE_SCOPE_INVALID')
    return parsed
  })
}
