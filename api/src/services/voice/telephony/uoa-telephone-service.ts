import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { safeFetch, type PinnedFetch, type ResolveHost } from '@nessie/runtime'
import { signTelephoneServiceAssertion } from '../../uoa-billing-actor.js'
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

export type TelephoneLookup = z.infer<typeof Lookup>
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
    | '/apps/v1/nessie/phone-profile/call-proof/start'
    | '/apps/v1/nessie/phone-profile/call-proof/verify'
    organizationId: string; teamId: string; callId: string; number: string;
    extra?: { challengeId: string; code: string } }) => {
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
      purpose: input.path.endsWith('/lookup') ? 'telephone-routing' : 'telephone-call-proof',
      organizationId, teamId, callId, number,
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
      number: string }): Promise<TelephoneLookup> => {
      const parsed = Lookup.safeParse(await post({ ...input,
        path: '/apps/v1/nessie/phone-profile/lookup' }))
      if (!parsed.success) return invalidUoaBillingResponse('an invalid telephone lookup')
      return parsed.data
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
  }
}
