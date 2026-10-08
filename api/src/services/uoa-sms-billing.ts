import Ajv2020 from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import {
  BILLING_SMS_PATHS,
  billingSmsFinalQuoteV1JsonSchema,
  billingSmsNumberV1JsonSchema,
  type BillingSmsFinalQuoteV1,
  type BillingSmsNumberV1,
  type BillingSmsQuoteRequestV1,
} from '@unlikeotherai/billing-statement-protocol'
import type { SmsQuoteAuthority } from '@nessie/team-admin'
import { createUoaBillingSubjectBody, invalidUoaBillingResponse,
  type UoaBillingClient } from './uoa-billing-client.js'

const ajv = new Ajv2020.default({ allErrors: true, strict: true })
addFormats.default(ajv)
const validateQuote = ajv.compile<BillingSmsFinalQuoteV1>(billingSmsFinalQuoteV1JsonSchema)
const validateNumber = ajv.compile<BillingSmsNumberV1>(billingSmsNumberV1JsonSchema)

/** UOA fetches and rates provider prices. Nessie supplies scope, never costs or markup. */
export const createUoaSmsBilling = (client: UoaBillingClient, localOrganizationId: string) => {
  const subject = createUoaBillingSubjectBody(client.subject)
  const quoteRequest = (country: string, direction: BillingSmsQuoteRequestV1['direction'],
    destination: string | null = null) => ({ ...subject, country, direction, destination,
    number_type: 'mobile' as const, carrier: null, mcc: null, mnc: null })
  const quote = async (country: string, direction: BillingSmsQuoteRequestV1['direction'],
    destination: string | null = null, quoteId?: string) => {
    const request = quoteRequest(country, direction, destination)
    const value = await client.post(quoteId ? BILLING_SMS_PATHS.verifyQuote : BILLING_SMS_PATHS.quote,
      { ...request, ...(quoteId ? { quote_id: quoteId } : {}) })
    if (!validateQuote(value) || value.scope.organisation_id !== client.subject.organizationId
      || value.scope.country !== country || value.scope.direction !== direction
      || value.scope.destination !== destination || value.scope.number_type !== 'mobile'
      || value.scope.carrier !== null || value.scope.mcc !== null || value.scope.mnc !== null
      || (quoteId && value.id !== quoteId)
      || value.rate_basis !== (direction === 'monthly' ? 'monthly_mobile'
        : direction === 'inbound' ? 'inbound_mobile' : 'maximum_mobile_carrier')
      || new Date(value.expires_at).getTime() <= Date.now()) {
      return invalidUoaBillingResponse('an invalid SMS quote')
    }
    return value
  }
  const presentQuote = (value: BillingSmsFinalQuoteV1) => ({
    id: value.id, amount: value.amount, currency: value.currency, expiresAt: value.expires_at,
    organizationId: localOrganizationId, country: value.scope.country,
    numberType: value.scope.number_type, direction: value.scope.direction,
    carrier: value.scope.carrier, mcc: value.scope.mcc, mnc: value.scope.mnc,
    rateBasis: value.rate_basis,
  })
  const authority: SmsQuoteAuthority = {
    quote: async ({ organizationId, country }) => {
      if (organizationId !== localOrganizationId) return invalidUoaBillingResponse('a mismatched SMS organisation')
      // Outbound prices require the recipient. A domestic preview must not become
      // an international authorization or claim an unverified carrier price.
      const values = await Promise.all([quote(country, 'monthly'), quote(country, 'inbound')])
      return values.map(presentQuote)
    },
    verify: async ({ organizationId, country, direction, quoteId }) => {
      if (organizationId !== localOrganizationId || direction === 'outbound') {
        return invalidUoaBillingResponse('a mismatched SMS quotation scope')
      }
      return presentQuote(await quote(country, direction, null, quoteId))
    },
  }
  const readNumber = async (path: string, resourceId: string, body: Record<string, unknown>,
    expectedPhone?: string) => {
    const value = await client.post(path, { ...subject, resource_id: resourceId, ...body })
    if (!validateNumber(value) || value.resource_id !== resourceId
      || value.organisation_id !== client.subject.organizationId
      || value.quote.scope.organisation_id !== client.subject.organizationId
      || value.quote.scope.direction !== 'monthly' || value.quote.rate_basis !== 'monthly_mobile'
      || value.quote.scope.destination !== null
      || (expectedPhone && value.phone_number !== expectedPhone)
      || (value.acquisition_authorized && !['paid', 'active'].includes(value.state))) {
      return invalidUoaBillingResponse('an invalid phone number payment')
    }
    if (value.checkout_url) {
      const url = new URL(value.checkout_url)
      if (url.protocol !== 'https:' || url.hostname !== 'checkout.stripe.com' || url.port
        || url.username || url.password || url.hash) {
        return invalidUoaBillingResponse('an invalid phone number checkout destination')
      }
    }
    // Paid terms survive the quote's display expiry. Only UOA authorizes acquisition.
    return value
  }
  return {
    authority, quote,
    beginNumber: (resourceId: string, quoteId: string, phoneNumber: string): Promise<BillingSmsNumberV1> =>
      readNumber(BILLING_SMS_PATHS.numberBegin, resourceId,
        { quote_id: quoteId, phone_number: phoneNumber }, phoneNumber),
    numberStatus: (resourceId: string) => readNumber(BILLING_SMS_PATHS.numberStatus, resourceId, {}),
    endNumber: (resourceId: string, reason: 'released' | 'acquisition_unavailable') =>
      readNumber(BILLING_SMS_PATHS.numberEnd, resourceId, { reason }),
  }
}
