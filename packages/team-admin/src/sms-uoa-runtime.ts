import Ajv2020 from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import { safeFetch, type PinnedFetch, type ResolveHost } from '@nessie/runtime'
import { BILLING_SMS_PATHS, billingSmsNumberV1JsonSchema, billingSmsReservationV1JsonSchema,
  billingSmsInboundReceiptV1JsonSchema, type BillingSmsInboundReceiptV1,
  billingSmsGrantV1JsonSchema, billingSmsStandingHoldV1JsonSchema, billingSmsFinalQuoteV1JsonSchema,
  billingSmsNumberEndResultV1JsonSchema, type BillingSmsNumberEndResultV1,
  billingSmsReleaseResultV1JsonSchema, type BillingSmsReleaseResultV1,
  billingSmsGrantRevokeResultV1JsonSchema, type BillingSmsGrantRevokeResultV1,
  billingSmsStandingRetireResultV1JsonSchema, type BillingSmsStandingRetireResultV1,
  type BillingSmsGrantV1, type BillingSmsStandingHoldV1, type BillingSmsFinalQuoteV1,
  type BillingSmsNumberV1, type BillingSmsReservationV1 } from '@unlikeotherai/billing-statement-protocol'
import { smsRateBasis } from './sms-provider-pricing.js'
import type { SmsDispatchBinding } from './sms-prepaid.js'
import { SmsDomainError, type SmsDomainDeps } from './sms-domain.js'
const invalidUoaBillingResponse = (_description: string): never => { throw new Error('Invalid SMS billing recovery response') }

const ajv = new Ajv2020.default({ allErrors: true, strict: true })
addFormats.default(ajv)
const validateNumber = ajv.compile<BillingSmsNumberV1>(billingSmsNumberV1JsonSchema)
const validateReservation = ajv.compile<BillingSmsReservationV1>(billingSmsReservationV1JsonSchema)
const validateInbound = ajv.compile<BillingSmsInboundReceiptV1>(billingSmsInboundReceiptV1JsonSchema)
const validateGrant = ajv.compile<BillingSmsGrantV1>(billingSmsGrantV1JsonSchema)
const validateHold = ajv.compile<BillingSmsStandingHoldV1>(billingSmsStandingHoldV1JsonSchema)
const validateQuote = ajv.compile<BillingSmsFinalQuoteV1>(billingSmsFinalQuoteV1JsonSchema)
const validateEnd = ajv.compile<BillingSmsNumberEndResultV1>(billingSmsNumberEndResultV1JsonSchema)
const validateRelease = ajv.compile<BillingSmsReleaseResultV1>(billingSmsReleaseResultV1JsonSchema)
const validateRevocation = ajv.compile<BillingSmsGrantRevokeResultV1>(billingSmsGrantRevokeResultV1JsonSchema)
const validateRetirement = ajv.compile<BillingSmsStandingRetireResultV1>(billingSmsStandingRetireResultV1JsonSchema)

/** Dedicated SMS recovery capability. No Ledger runtime key or fabricated human assertion. */
export const createUoaSmsRuntime = (env: NodeJS.ProcessEnv = process.env,
  deps: { fetchImpl?: PinnedFetch; resolveHost?: ResolveHost } = {}) => {
  const appKey = env.UOA_SMS_RUNTIME_APP_KEY_NESSIE?.trim()
  if (!appKey || !/^uoa_app_[A-Za-z0-9_-]{16,}$/.test(appKey)) return null
  let origin: URL
  try { origin = new URL(env.UOA_BASE_URL ?? 'https://authentication.unlikeotherai.com') } catch { return null }
  if ((!['https:', ...(env.NODE_ENV === 'production' ? [] : ['http:'])].includes(origin.protocol))
    || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) return null
  const post = async (path: string, body: Record<string, unknown>, missingAllowed = false) => {
    const response = await safeFetch(new URL(path, origin), { method: 'POST',
      signal: AbortSignal.timeout(30000),
      headers: { 'X-UOA-App-Key': appKey, 'Content-Type': 'application/json', Accept: 'application/json',
        'Cache-Control': 'no-store' }, body: JSON.stringify({ product: 'nessie', ...body }) },
      { maxRedirects: 0, fetchImpl: deps.fetchImpl, resolveHost: deps.resolveHost })
    if (missingAllowed && response.status === 404) {
      const value = await response.json() as Record<string, unknown>
      if (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 2
        && value.code === 'BILLING_SMS_RESOURCE_NOT_FOUND' && value.resource_id === body.resource_id) return null
      return invalidUoaBillingResponse('an unproved missing SMS resource')
    }
    if (response.status === 402) {
      const value = await response.json() as Record<string, unknown> | null
      if (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 3
        && value.code === 'BILLING_SMS_INSUFFICIENT_CREDITS' && value.reason === 'insufficient_prepaid_credits'
        && value.can_dispatch === false) throw new SmsDomainError('BILLING_SMS_INSUFFICIENT_CREDITS', 402)
      return invalidUoaBillingResponse('an invalid SMS prepaid refusal')
    }
    if (!response.ok) throw new Error('SMS billing recovery unavailable')
    return response.json()
  }
  const reservation = async (path: string, binding: SmsDispatchBinding, body: Record<string, unknown> = {}) => {
    const value = await post(path, { dispatch_id: binding.dispatchId,
      request_fingerprint: binding.fingerprint, ...body })
    if (!validateReservation(value) || value.dispatch_id !== binding.dispatchId) {
      return invalidUoaBillingResponse('an invalid SMS reservation')
    }
    return value
  }
  const cancelNumber = async (resourceId: string, reason: 'released' | 'acquisition_unavailable') => {
    const value = await post(BILLING_SMS_PATHS.numberEnd, { resource_id: resourceId, reason })
    if (!validateEnd(value) || value.resource_id !== resourceId
      || !['ending', 'ended', 'refund_required', 'recovery_required'].includes(value.state)
      || value.acquisition_authorized) return invalidUoaBillingResponse('an invalid phone number cancellation')
    return value as BillingSmsNumberEndResultV1 & { state: 'ending' | 'ended' | 'refund_required' | 'recovery_required' }
  }
  return {
    cancelNumber,
    numberStatus: async (resourceId: string) => {
      const value = await post(BILLING_SMS_PATHS.numberRuntimeStatus, { resource_id: resourceId }, true)
      if (value === null) return null
      if (!validateNumber(value) || value.resource_id !== resourceId) {
        return invalidUoaBillingResponse('an invalid SMS monthly resource')
      }
      return value
    },
    standingStatus: async (resourceId: string, allocationId: string) => {
      const value = await post(BILLING_SMS_PATHS.standingStatus, { number_id: resourceId, allocation_id: allocationId })
      if (!validateHold(value) || value.number_id !== resourceId || value.allocation_id !== allocationId) {
        return invalidUoaBillingResponse('an invalid standing SMS hold')
      }
      return value
    },
    retireStanding: async (resourceId: string, allocationId: string) => {
      const value = await post(BILLING_SMS_PATHS.standingRetire, { number_id: resourceId, allocation_id: allocationId })
      if (!validateRetirement(value) || value.number_id !== resourceId || value.allocation_id !== allocationId
        || value.state !== 'retired') return invalidUoaBillingResponse('an invalid standing SMS retirement')
    },
    readGrant: async (grantId: string) => {
      const value = await post(BILLING_SMS_PATHS.grantRead, { grant_id: grantId })
      if (!validateGrant(value) || value.id !== grantId) return invalidUoaBillingResponse('an invalid SMS grant')
      return value
    },
    revokeGrant: async (grantId: string) => {
      const value = await post(BILLING_SMS_PATHS.grantRevoke, { grant_id: grantId })
      if (!validateRevocation(value) || ('id' in value ? value.id : value.grant_id) !== grantId
        || value.state !== 'revoked') {
        return invalidUoaBillingResponse('an invalid SMS grant revocation')
      }
    },
    reserveDelegated: async (binding: SmsDispatchBinding, scope: {
      grantId: string; delegateId: string; organizationId: string; teamId: string; userId: string
    }, country: string) => {
      const quote = await post(BILLING_SMS_PATHS.grantQuote, { grant_id: scope.grantId,
        country, destination: binding.to })
      if (!validateQuote(quote) || quote.scope.organisation_id !== scope.organizationId
        || quote.scope.country !== country || quote.scope.direction !== 'outbound'
        || quote.scope.destination !== binding.to || quote.scope.carrier !== null || quote.scope.mcc !== null
        || quote.scope.mnc !== null || quote.scope.number_type !== binding.numberType
        || quote.rate_basis !== smsRateBasis('outbound', binding.numberType)
        || Date.parse(quote.expires_at) <= Date.now()) return invalidUoaBillingResponse('an invalid delegated SMS quote')
      const value = await post(BILLING_SMS_PATHS.reserve, { organisation_id: scope.organizationId,
        team_id: scope.teamId, user_id: scope.userId, grant_id: scope.grantId, delegate_id: scope.delegateId,
        dispatch_id: binding.dispatchId, request_fingerprint: binding.fingerprint, number_id: binding.resourceId,
        allocation_id: binding.allocationId, account_sid: binding.accountSid, from: binding.from, to: binding.to,
        max_segments: binding.maxSegments, quote_id: quote.id })
      if (!validateReservation(value) || value.dispatch_id !== binding.dispatchId || value.state !== 'reserved'
        || value.dispatch_token !== null || value.message_sid !== null) {
        return invalidUoaBillingResponse('an invalid delegated SMS reservation')
      }
    },
    inboundReceipt: async (resourceId: string, allocationId: string, messageSid: string,
      scope: { organizationId: string; teamId: string }) => {
      const value = await post(BILLING_SMS_PATHS.inboundReceipt, { number_id: resourceId,
        allocation_id: allocationId, message_sid: messageSid,
        organisation_id: scope.organizationId, team_id: scope.teamId })
      if (!validateInbound(value) || value.message_sid !== messageSid) {
        return invalidUoaBillingResponse('an invalid inbound SMS receipt')
      }
      return value
    },
    claim: (binding: SmsDispatchBinding) => reservation(BILLING_SMS_PATHS.claim, binding),
    receipt: async (binding: SmsDispatchBinding, messageSid: string) => {
      const value = await reservation(BILLING_SMS_PATHS.receipt, binding, { message_sid: messageSid })
      if (value.message_sid !== messageSid) return invalidUoaBillingResponse('a mismatched SMS receipt')
      return value
    },
    release: async (binding: SmsDispatchBinding, dispatchToken: string | null) => {
      const value = await post(BILLING_SMS_PATHS.release, {
        dispatch_id: binding.dispatchId, request_fingerprint: binding.fingerprint,
        proof: 'no_provider_dispatch', dispatch_token: dispatchToken,
      })
      if (!validateRelease(value) || value.dispatch_id !== binding.dispatchId || value.state !== 'released') {
        return invalidUoaBillingResponse('an invalid SMS release')
      }
    },
    attachNumber: async (input: Parameters<NonNullable<SmsDomainDeps['attachNumberBilling']>>[0]) => {
      const { terms } = input
      const verifyTerms = (value: unknown, attached: boolean) => {
        if (!validateNumber(value) || value.resource_id !== input.resourceId || !value.acquisition_authorized
          || value.organisation_id !== input.externalOrganizationId
          || value.quote.scope.organisation_id !== value.organisation_id
          || value.phone_number !== terms.phoneNumber || value.quote.id !== terms.quoteId
          || value.quote.scope.country !== terms.country || value.quote.scope.number_type !== terms.numberType
          || value.quote.scope.direction !== 'monthly' || value.quote.scope.destination !== null
          || value.quote.scope.carrier !== null || value.quote.scope.mcc !== null || value.quote.scope.mnc !== null
          || value.quote.rate_basis !== smsRateBasis('monthly', terms.numberType)
          || (terms.amount !== undefined && (value.quote.amount !== terms.amount
            || value.quote.currency !== terms.currency))
          || (value.state !== 'active' && (attached || value.state !== 'paid'))) {
          return invalidUoaBillingResponse('an invalid phone number attachment')
        }
        return value.quote
      }
      const paid = verifyTerms(await post(BILLING_SMS_PATHS.numberRuntimeStatus,
        { resource_id: input.resourceId }), false)
      const active = verifyTerms(await post(BILLING_SMS_PATHS.numberAttach, { resource_id: input.resourceId,
        account_sid: input.accountSid, phone_number_sid: input.providerSid }), true)
      // Legacy operations captured only the UOA quote ID. Its paid price must survive attachment too.
      if (paid.amount !== active.amount || paid.currency !== active.currency) {
        return invalidUoaBillingResponse('changed phone number payment terms')
      }
    },
    endNumber: async (resourceId: string, reason: 'released' | 'acquisition_unavailable') => {
    const proof = await cancelNumber(resourceId, reason)
    // Ending/refund recovery is not cancellation completion. Keep the durable caller operation pending.
    if (proof.state !== 'ended') throw new SmsDomainError('BILLING_RECOVERY_REQUIRED', 503)
  } }
}
