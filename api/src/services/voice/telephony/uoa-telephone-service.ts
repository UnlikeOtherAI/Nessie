import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { safeFetch, type PinnedFetch, type ResolveHost } from '@nessie/runtime'
import type { SmsDispatchBinding } from '@nessie/team-admin'
import { signTelephoneServiceAssertion, signTelephoneSmsServiceAssertion } from '../../uoa-billing-actor.js'
import { loadUoaTelephoneServiceSettings, invalidUoaBillingResponse,
  UoaBillingError } from '../../uoa-billing-client.js'
import { readUoaBillingJson, uoaBillingRefusal } from '../../uoa-billing-errors.js'

const E164 = z.string().regex(/^\+[1-9][0-9]{6,14}$/)
const Base = z.object({ authentication: z.literal('none') })
const Lookup = Base.extend({ match: z.discriminatedUnion('state', [
  z.object({ state: z.literal('pending') }).strict(),
  z.object({ state: z.literal('ambiguous') }).strict(),
  z.object({ state: z.literal('verified'), subject: z.string().min(1),
    verifiedAt: z.string().datetime() }).strict(),
]).nullable() }).strict()
const Admission = z.union([
  z.object({ status: z.literal('admitted'), authentication: z.literal('registered_caller_id'),
    assurance: z.literal('registered_caller_id'), possession_verified_this_call: z.literal(false),
    subject: z.string().min(1), tokenVersion: z.number().int().nonnegative(),
    organisationId: z.string().uuid(), teamId: z.string().uuid(), callId: z.string().uuid(),
    issuedAt: z.string().datetime(), expiresAt: z.string().datetime(),
    ownerActive: z.literal(true).optional() }).strict(),
  z.object({ status: z.enum(['pending', 'ambiguous', 'no_match', 'invalid', 'owner_inactive']),
    authentication: z.literal('none'), ownerActive: z.literal(true).optional() }).strict(),
])
const SmsAdmission = z.union([
  z.object({ status: z.literal('admitted'), authentication: z.literal('none'),
    eligibility: z.literal('verified_team_number'), subject: z.string().min(1),
    tokenVersion: z.number().int().nonnegative(), organisationId: z.string().uuid(),
    teamId: z.string().uuid(), accountSid: z.string().regex(/^AC[a-fA-F0-9]{32}$/),
    messageSid: z.string().regex(/^SM[a-fA-F0-9]{32}$/), issuedAt: z.string().datetime(),
    expiresAt: z.string().datetime(), ownerActive: z.literal(true).optional() }).strict(),
  z.object({ status: z.enum(['pending', 'ambiguous', 'no_match', 'invalid', 'owner_inactive']),
    authentication: z.literal('none'), ownerActive: z.literal(true).optional() }).strict(),
])
const Challenge = z.object({ status: z.literal('challenge'), challengeId: z.string().uuid(),
  expiresAt: z.string().datetime(), delivery: z.object({ number: E164,
    code: z.string().regex(/^[0-9]{6}$/) }).strict() }).strict()
const NoProof = Base.extend({ status: z.enum([
  'pending', 'ambiguous', 'no_match', 'invalid', 'expired', 'used',
]) }).strict()
const Proof = z.object({ status: z.literal('verified'),
  authentication: z.literal('telephone_sms'), subject: z.string().min(1),
  tokenVersion: z.number().int().nonnegative(), organisationId: z.string().uuid(),
  teamId: z.string().uuid(), callId: z.string().uuid(),
  verifiedAt: z.string().datetime(), expiresAt: z.string().datetime() }).strict()
const Reservation = z.object({ dispatch_id: z.string().uuid(), reservation_id: z.string().min(1).max(160),
  state: z.literal('reserved'), dispatch_token: z.null(), reserved_credits: z.string().regex(/^\d+(?:\.\d+)?$/),
  consumed_credits: z.null(), message_sid: z.null() }).strict()

export type TelephoneLookup = z.infer<typeof Lookup>
export type TelephoneAdmission = z.infer<typeof Admission>
export type TelephoneSmsAdmission = z.infer<typeof SmsAdmission>
export type TelephoneProof = z.infer<typeof Proof>
export type TelephoneChallenge = z.infer<typeof Challenge>

export type TelephoneServiceDeps = {
  env?: NodeJS.ProcessEnv
  fetchImpl?: PinnedFetch
  resolveHost?: ResolveHost
  now?: () => number
  randomId?: () => string
}

/** UOA service operations are available only after a signed Twilio call is bound to an owned number. */
export const uoaTelephoneService = (deps: TelephoneServiceDeps = {}) => {
  const settings = loadUoaTelephoneServiceSettings(deps.env)
  const post = async (input: { path: '/apps/v1/nessie/phone-profile/lookup'
    | '/apps/v1/nessie/phone-profile/call-admission'
    | '/apps/v1/nessie/phone-profile/call-proof/start'
    | '/apps/v1/nessie/phone-profile/call-proof/verify'
    | '/apps/v1/nessie/phone-profile/call-proof/reserve'
    organizationId: string; teamId: string; callId: string; number: string;
    ownerSubject?: string | null
    extra?: Record<string, unknown> }) => {
    const number = E164.parse(input.number)
    const callId = z.string().uuid().parse(input.callId)
    const organizationId = z.string().uuid().parse(input.organizationId)
    const teamId = z.string().uuid().parse(input.teamId)
    const url = new URL(input.path, `${settings.baseUrl}/`)
    if (url.origin !== settings.baseUrl || url.pathname !== input.path || url.search || url.hash) {
      throw new UoaBillingError('UOA_BILLING_ACTION_INVALID', 'Invalid telephone service path.', 502)
    }
    const assertion = signTelephoneServiceAssertion(settings, {
      audience: url.toString(),
      purpose: input.path.endsWith('/lookup') || input.path.endsWith('/call-admission')
        ? 'telephone-routing' : 'telephone-call-proof',
      organizationId, teamId, callId, number,
      ownerSubject: input.ownerSubject,
      nowSeconds: deps.now?.() ?? Math.floor(Date.now() / 1000),
      jti: deps.randomId?.() ?? randomUUID(),
    })
    let response: Response
    try {
      response = await safeFetch(url, { method: 'POST',
        headers: { Accept: 'application/json', 'Cache-Control': 'no-store',
          'Content-Type': 'application/json', 'X-UOA-App-Key': settings.appKey,
          'X-UOA-Service-Assertion': assertion },
        body: JSON.stringify({ number, ...input.extra }), signal: AbortSignal.timeout(10_000),
      }, { fetchImpl: deps.fetchImpl, maxRedirects: 0, resolveHost: deps.resolveHost })
    } catch {
      throw new UoaBillingError('UOA_BILLING_UPSTREAM_REJECTED',
        'Telephone identity service is temporarily unavailable.', 503)
    }
    if (!response.ok) throw await uoaBillingRefusal(response, input.path)
    return readUoaBillingJson(response)
  }
  return {
    lookup: async (input: { organizationId: string; teamId: string; callId: string;
      number: string; ownerSubject?: string | null }): Promise<TelephoneLookup> => {
      const parsed = Lookup.safeParse(await post({ ...input,
        path: '/apps/v1/nessie/phone-profile/lookup' }))
      if (!parsed.success) return invalidUoaBillingResponse('an invalid telephone lookup')
      return parsed.data
    },
    callAdmission: async (input: { organizationId: string; teamId: string; callId: string;
      number: string; ownerSubject?: string | null }): Promise<TelephoneAdmission> => {
      const parsed = Admission.safeParse(await post({ ...input,
        path: '/apps/v1/nessie/phone-profile/call-admission' }))
      if (!parsed.success) return invalidUoaBillingResponse('an invalid registered caller admission')
      if (parsed.data.status === 'admitted' && (parsed.data.organisationId !== input.organizationId
        || parsed.data.teamId !== input.teamId || parsed.data.callId !== input.callId
        || (input.ownerSubject && parsed.data.ownerActive !== true)
        || Date.parse(parsed.data.issuedAt) > Date.now() + 30_000
        || Date.parse(parsed.data.expiresAt) <= Date.now()
        || Date.parse(parsed.data.expiresAt) > Date.now() + 5 * 60_000 + 30_000)) {
        return invalidUoaBillingResponse('a mismatched registered caller admission')
      }
      return parsed.data
    },
    smsAdmission: async (input: { organizationId: string; teamId: string;
      accountSid: string; messageSid: string; number: string;
      ownerSubject?: string | null }): Promise<TelephoneSmsAdmission> => {
      const number = E164.parse(input.number)
      const accountSid = z.string().regex(/^AC[a-fA-F0-9]{32}$/).parse(input.accountSid)
      const messageSid = z.string().regex(/^SM[a-fA-F0-9]{32}$/).parse(input.messageSid)
      const organizationId = z.string().uuid().parse(input.organizationId)
      const teamId = z.string().uuid().parse(input.teamId)
      const path = '/apps/v1/nessie/phone-profile/sms-admission'
      const url = new URL(path, `${settings.baseUrl}/`)
      if (url.origin !== settings.baseUrl || url.pathname !== path || url.search || url.hash) {
        throw new UoaBillingError('UOA_BILLING_ACTION_INVALID', 'Invalid telephone SMS path.', 502)
      }
      const assertion = signTelephoneSmsServiceAssertion(settings, {
        audience: url.toString(), organizationId, teamId, accountSid, messageSid, number,
        ownerSubject: input.ownerSubject, nowSeconds: deps.now?.() ?? Math.floor(Date.now() / 1000),
        jti: deps.randomId?.() ?? randomUUID(),
      })
      let response: Response
      try {
        response = await safeFetch(url, { method: 'POST',
          headers: { Accept: 'application/json', 'Cache-Control': 'no-store',
            'Content-Type': 'application/json', 'X-UOA-App-Key': settings.appKey,
            'X-UOA-Service-Assertion': assertion },
          body: JSON.stringify({ number }), signal: AbortSignal.timeout(10_000),
        }, { fetchImpl: deps.fetchImpl, maxRedirects: 0, resolveHost: deps.resolveHost })
      } catch {
        throw new UoaBillingError('UOA_BILLING_UPSTREAM_REJECTED',
          'Telephone SMS admission is temporarily unavailable.', 503)
      }
      if (!response.ok) throw await uoaBillingRefusal(response, path)
      const parsed = SmsAdmission.safeParse(await readUoaBillingJson(response))
      if (!parsed.success) return invalidUoaBillingResponse('an invalid SMS admission')
      const result = parsed.data
      if (result.status === 'admitted' && (result.organisationId !== organizationId
        || result.teamId !== teamId
        || result.accountSid.toLowerCase() !== accountSid.toLowerCase()
        || result.messageSid.toLowerCase() !== messageSid.toLowerCase()
        || (input.ownerSubject && result.ownerActive !== true)
        || Date.parse(result.issuedAt) > Date.now() + 30_000
        || Date.parse(result.expiresAt) <= Date.now()
        || Date.parse(result.expiresAt) > Date.now() + 60_000)) {
        return invalidUoaBillingResponse('a mismatched SMS admission')
      }
      return result
    },
    startProof: async (input: { organizationId: string; teamId: string; callId: string;
      number: string }): Promise<TelephoneChallenge | z.infer<typeof NoProof>> => {
      const value = await post({ ...input, path: '/apps/v1/nessie/phone-profile/call-proof/start' })
      const challenge = Challenge.safeParse(value)
      if (challenge.success) {
        if (challenge.data.delivery.number !== input.number
          || Date.parse(challenge.data.expiresAt) <= Date.now()) {
          return invalidUoaBillingResponse('an invalid telephone proof challenge')
        }
        return challenge.data
      }
      const refusal = NoProof.safeParse(value)
      if (!refusal.success) return invalidUoaBillingResponse('an invalid telephone proof response')
      return refusal.data
    },
    verifyProof: async (input: { organizationId: string; teamId: string; callId: string;
      number: string; challengeId: string; code: string }): Promise<TelephoneProof | z.infer<typeof NoProof>> => {
      const { challengeId, code, ...call } = input
      const value = await post({ ...call, path: '/apps/v1/nessie/phone-profile/call-proof/verify',
        extra: { challengeId: z.string().uuid().parse(challengeId),
          code: z.string().regex(/^[0-9]{6}$/).parse(code) } })
      const proof = Proof.safeParse(value)
      if (proof.success) {
        if (proof.data.organisationId !== input.organizationId
          || proof.data.teamId !== input.teamId || proof.data.callId !== input.callId
          || Date.parse(proof.data.expiresAt) <= Date.now()) {
          return invalidUoaBillingResponse('an invalid telephone proof')
        }
        return proof.data
      }
      const refusal = NoProof.safeParse(value)
      if (!refusal.success) return invalidUoaBillingResponse('an invalid telephone proof refusal')
      return refusal.data
    },
    reserveProofSms: async (input: { organizationId: string; teamId: string; callId: string;
      number: string; challengeId: string; binding: SmsDispatchBinding }): Promise<void> => {
      if (input.binding.dispatchId !== input.challengeId || input.binding.teamId !== input.teamId
        || input.binding.to !== input.number || input.binding.grantId !== null
        || input.binding.delegateId !== null) {
        return invalidUoaBillingResponse('a mismatched telephone SMS reservation')
      }
      const value = await post({ ...input, path: '/apps/v1/nessie/phone-profile/call-proof/reserve',
        extra: { challengeId: input.challengeId, dispatch_id: input.binding.dispatchId,
          request_fingerprint: input.binding.fingerprint, number_id: input.binding.resourceId,
          allocation_id: input.binding.allocationId, account_sid: input.binding.accountSid,
          from: input.binding.from, max_segments: input.binding.maxSegments } })
      const reservation = Reservation.safeParse(value)
      if (!reservation.success || reservation.data.dispatch_id !== input.binding.dispatchId) {
        return invalidUoaBillingResponse('an invalid telephone SMS reservation')
      }
    },
  }
}
