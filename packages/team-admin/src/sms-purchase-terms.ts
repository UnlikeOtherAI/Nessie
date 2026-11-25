import { z } from 'zod'
import { PhoneNumberType } from '@nessie/schemas'
import { SmsDomainError, type SmsNumberPayment } from './sms-domain.js'
import { smsRateBasis } from './sms-provider-pricing.js'
import { SmsE164 } from './sms-provider-request.js'

export const PurchaseInput = z.object({ applicationId: z.string().uuid(), number: SmsE164,
  name: z.string().trim().min(1).max(120), description: z.string().max(1000),
  quoteId: z.string().min(1), addressId: z.string().uuid().nullable(), idempotencyKey: z.string().uuid(),
  requireVoice: z.boolean().default(false), requireSms: z.boolean().default(true),
  allowCalls: z.boolean().default(false) }).strict()
export type SmsPurchaseInput = z.input<typeof PurchaseInput>

// Only a verified monthly quote can create these terms. Previous releases sold mobile numbers only.
const Stored = PurchaseInput.extend({ acceptedPrice: z.object({
  country: z.string().length(2), numberType: PhoneNumberType,
  amount: z.string().regex(/^\d+(?:\.\d+)?$/), currency: z.string().regex(/^[A-Z]{3}$/),
}).strict().optional() })

export const readSmsPurchase = (input: unknown) => {
  const { acceptedPrice, ...request } = Stored.parse(input)
  return { request, acceptedPrice }
}

export const smsMonthlyTerms = (input: unknown, country: string) => {
  const { request, acceptedPrice } = readSmsPurchase(input)
  if (acceptedPrice && acceptedPrice.country !== country) throw new SmsDomainError('PAYMENT_SCOPE_CHANGED')
  return { quoteId: request.quoteId, phoneNumber: request.number, country,
    numberType: acceptedPrice?.numberType ?? 'mobile',
    amount: acceptedPrice?.amount, currency: acceptedPrice?.currency }
}
export type SmsMonthlyTerms = ReturnType<typeof smsMonthlyTerms>

export const assertSmsPurchasePayment = (operation: { id: string; input: unknown; organizationId: string },
  country: string, payment: SmsNumberPayment) => {
  const terms = smsMonthlyTerms(operation.input, country)
  const quote = payment.paymentQuote
  if (!quote || payment.resource_id !== operation.id || payment.phone_number !== terms.phoneNumber
    || quote.id !== terms.quoteId || quote.organizationId !== operation.organizationId
    || quote.country !== terms.country || quote.numberType !== terms.numberType || quote.direction !== 'monthly'
    || quote.carrier !== null || quote.mcc !== null || quote.mnc !== null
    || quote.rateBasis !== smsRateBasis('monthly', terms.numberType)
    || (terms.amount !== undefined && (quote.amount !== terms.amount || quote.currency !== terms.currency))
    || (payment.acquisition_authorized && payment.state !== 'paid' && payment.state !== 'active')) {
    throw new SmsDomainError('PAYMENT_SCOPE_CHANGED')
  }
}
