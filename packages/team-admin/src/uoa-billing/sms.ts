import Ajv2020 from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import {
  BILLING_SMS_PATHS,
  billingSmsFinalQuoteV1JsonSchema,
  billingSmsNumberV1JsonSchema,
  billingSmsReservationV1JsonSchema,
  billingSmsStandingHoldV1JsonSchema, billingSmsGrantV1JsonSchema,
  type BillingSmsFinalQuoteV1,
  type BillingSmsNumberV1,
  type BillingSmsQuoteRequestV1,
  type BillingSmsReservationV1,
  type BillingSmsStandingHoldV1, type BillingSmsGrantV1,
} from '@unlikeotherai/billing-statement-protocol'
import { smsRateBasis, type SmsQuoteAuthority } from '../sms-provider-pricing.js'
import type { SmsDispatchBinding } from '../sms-prepaid.js'
import { createUoaBillingSubjectBody, type UoaBillingClient } from './client.js'
import { invalidUoaBillingResponse, UoaBillingError } from './errors.js'

const ajv = new Ajv2020.default({ allErrors: true, strict: true })
addFormats.default(ajv)
const validateQuote = ajv.compile<BillingSmsFinalQuoteV1>(billingSmsFinalQuoteV1JsonSchema)
const validateNumber = ajv.compile<BillingSmsNumberV1>(billingSmsNumberV1JsonSchema)
const validateReservation = ajv.compile<BillingSmsReservationV1>(billingSmsReservationV1JsonSchema)
const validateHold = ajv.compile<BillingSmsStandingHoldV1>(billingSmsStandingHoldV1JsonSchema)
const validateGrant = ajv.compile<BillingSmsGrantV1>(billingSmsGrantV1JsonSchema)

/** UOA fetches and rates provider prices. Nessie supplies scope, never costs or markup. */
export const createUoaSmsBilling = (client: UoaBillingClient, localOrganizationId: string) => {
  const subject = createUoaBillingSubjectBody(client.subject)
  const quoteRequest = (country: string, direction: BillingSmsQuoteRequestV1['direction'],
    destination: string | null = null, numberType: BillingSmsQuoteRequestV1['number_type'] = 'mobile') => ({
    ...subject, country, direction, destination,
    number_type: numberType, carrier: null, mcc: null, mnc: null })
  const quote = async (country: string, direction: BillingSmsQuoteRequestV1['direction'],
    destination: string | null = null, quoteId?: string,
    numberType: BillingSmsQuoteRequestV1['number_type'] = 'mobile') => {
    const request = quoteRequest(country, direction, destination, numberType)
    const value = await client.post(quoteId ? BILLING_SMS_PATHS.verifyQuote : BILLING_SMS_PATHS.quote,
      { ...request, ...(quoteId ? { quote_id: quoteId } : {}) })
    if (!validateQuote(value) || value.scope.organisation_id !== client.subject.organizationId
      || value.scope.country !== country || value.scope.direction !== direction
      || value.scope.destination !== destination || value.scope.number_type !== numberType
      || value.scope.carrier !== null || value.scope.mcc !== null || value.scope.mnc !== null
      || (quoteId && value.id !== quoteId)
      || value.rate_basis !== smsRateBasis(direction, numberType)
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
    quote: async ({ organizationId, country, numberType = 'mobile' }) => {
      if (organizationId !== localOrganizationId) return invalidUoaBillingResponse('a mismatched SMS organisation')
      // Outbound prices require the recipient. A domestic preview must not become
      // an international authorization or claim an unverified carrier price.
      const [monthly, inbound] = await Promise.all([
        quote(country, 'monthly', null, undefined, numberType),
        quote(country, 'inbound', null, undefined, numberType).catch((error: unknown) => {
          if (error instanceof UoaBillingError && ['BILLING_SMS_QUOTE_UNAVAILABLE', 'BILLING_SMS_ROUTE_BOUND_REQUIRED',
            'BILLING_SMS_PROVIDER_EVIDENCE_UNAVAILABLE'].includes(error.code)) return null
          throw error
        }),
      ])
      return inbound ? [presentQuote(monthly), presentQuote(inbound)] : [presentQuote(monthly)]
    },
    verify: async ({ organizationId, country, direction, quoteId, numberType }) => {
      if (organizationId !== localOrganizationId || direction === 'outbound') {
        return invalidUoaBillingResponse('a mismatched SMS quotation scope')
      }
      return presentQuote(await quote(country, direction, null, quoteId, numberType))
    },
  }
  const readNumber = async (path: string, resourceId: string, body: Record<string, unknown>,
    expectedPhone?: string, expectedQuoteId?: string) => {
    const value = await client.post(path, { ...subject, resource_id: resourceId, ...body })
    if (!validateNumber(value) || value.resource_id !== resourceId
      || value.organisation_id !== client.subject.organizationId
      || value.quote.scope.organisation_id !== client.subject.organizationId
      || value.quote.scope.direction !== 'monthly'
      || value.quote.rate_basis !== smsRateBasis('monthly', value.quote.scope.number_type)
      || value.quote.scope.carrier !== null || value.quote.scope.mcc !== null || value.quote.scope.mnc !== null
      || value.quote.scope.destination !== null
      || (expectedPhone && value.phone_number !== expectedPhone)
      || (expectedQuoteId && value.quote.id !== expectedQuoteId)
      || (value.acquisition_authorized && !['paid', 'active'].includes(value.state))) {
      return invalidUoaBillingResponse('an invalid phone number payment')
    }
    if (value.checkout_url) {
      const url = new URL(value.checkout_url)
      if (url.protocol !== 'https:' || url.hostname !== 'checkout.stripe.com' || url.port
        || url.username || url.password) {
        return invalidUoaBillingResponse('an invalid phone number checkout destination')
      }
    }
    // Paid terms survive the quote's display expiry. Only UOA authorizes acquisition.
    return { ...value, paymentQuote: presentQuote(value.quote) }
  }
  return {
    authority, quote,
    beginNumber: (resourceId: string, quoteId: string, phoneNumber: string) =>
      readNumber(BILLING_SMS_PATHS.numberBegin, resourceId,
        { quote_id: quoteId, phone_number: phoneNumber }, phoneNumber, quoteId),
    numberStatus: (resourceId: string) => readNumber(BILLING_SMS_PATHS.numberStatus, resourceId, {}),
    subject: client.subject,
    standingHold: async (resourceId: string, allocationId: string, reserveCredits: string, key: string) => {
      const value = await client.post(BILLING_SMS_PATHS.standingHold, { ...subject, number_id: resourceId,
        allocation_id: allocationId, reserve_credits: reserveCredits, idempotency_key: key })
      if (!validateHold(value) || value.number_id !== resourceId || value.allocation_id !== allocationId
        || value.state !== 'active') return invalidUoaBillingResponse('an invalid incoming SMS hold')
      return value
    },
    grant: async (resourceId: string, allocationId: string, delegateId: string, key: string) => {
      const value = await client.post(BILLING_SMS_PATHS.grant, { ...subject, number_id: resourceId,
        allocation_id: allocationId, delegate_id: delegateId, max_segments: 49, idempotency_key: key })
      if (!validateGrant(value) || value.id !== key || value.number_id !== resourceId
        || value.allocation_id !== allocationId
        || value.delegate_id !== delegateId || value.max_segments !== 49 || value.state !== 'active') {
        return invalidUoaBillingResponse('an invalid SMS agent authority')
      }
      return value
    },
    reserve: async (binding: SmsDispatchBinding, country: string) => {
      const rated = await quote(country, 'outbound', binding.to, undefined, binding.numberType)
      const value = await client.post(BILLING_SMS_PATHS.reserve, { ...subject,
        dispatch_id: binding.dispatchId, request_fingerprint: binding.fingerprint,
        number_id: binding.resourceId, allocation_id: binding.allocationId, account_sid: binding.accountSid,
        from: binding.from, to: binding.to, max_segments: binding.maxSegments, quote_id: rated.id,
        grant_id: null, delegate_id: null,
      })
      if (!validateReservation(value) || value.dispatch_id !== binding.dispatchId || value.state !== 'reserved'
        || value.dispatch_token !== null || value.message_sid !== null) {
        return invalidUoaBillingResponse('an invalid SMS prepaid reservation')
      }
    },
  }
}
