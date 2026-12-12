import { createHash, sign as signBytes, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { safeFetch, type PinnedFetch, type ResolveHost } from '@nessie/runtime'
import type { TelephoneRoutingSettings } from './telephone-sms-admission.js'
import { SmsDomainError } from './sms-domain.js'
const encodeJson = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
/** Telephone assertions bind one provider-authenticated call without impersonating a member. */
export const signTelephoneServiceAssertion = (
  settings: Pick<TelephoneRoutingSettings, 'actorIssuer' | 'actorKey' | 'actorKeyId'>,
  input: {
    audience: string
    purpose: 'telephone-routing' | 'telephone-call-proof'
    organizationId: string
    teamId: string
    callId: string
    number: string
    ownerSubject?: string | null
    nowSeconds: number
    jti: string
  },
): string => {
  const header = encodeJson({ alg: 'RS256', kid: settings.actorKeyId,
    typ: input.purpose === 'telephone-routing'
      ? 'uoa-telephone-routing+jwt' : 'uoa-telephone-call-proof+jwt' })
  const payload = encodeJson({
    iss: settings.actorIssuer, aud: input.audience, purpose: input.purpose,
    product: 'nessie', organisation_id: input.organizationId,
    team_id: input.teamId, call_id: input.callId,
    number_digest: createHash('sha256').update(input.number).digest('hex'),
    ...(input.ownerSubject ? { owner_subject: input.ownerSubject } : {}),
    jti: input.jti, iat: input.nowSeconds, exp: input.nowSeconds + 45,
  })
  const signingInput = `${header}.${payload}`
  const signature = signBytes('RSA-SHA256', Buffer.from(signingInput),
    settings.actorKey).toString('base64url')
  return `${signingInput}.${signature}`
}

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

export type TelephoneAdmission = z.infer<typeof Admission>
export const createTelephoneCallAdmission = (settings: TelephoneRoutingSettings, deps: {
  fetchImpl?: PinnedFetch; resolveHost?: ResolveHost; now?: () => number; randomId?: () => string
} = {}) => async (input: { organizationId: string; teamId: string; callId: string;
  number: string; ownerSubject?: string | null
}): Promise<TelephoneAdmission> => {
  z.string().uuid().parse(input.organizationId)
  z.string().uuid().parse(input.teamId)
  z.string().uuid().parse(input.callId)
  z.string().regex(/^\+[1-9][0-9]{6,14}$/).parse(input.number)
  const url = new URL('/apps/v1/nessie/phone-profile/call-admission', settings.baseUrl)
  const assertion = signTelephoneServiceAssertion(settings, { ...input, audience: url.toString(),
    purpose: 'telephone-routing', nowSeconds: deps.now?.() ?? Math.floor(Date.now() / 1000),
    jti: deps.randomId?.() ?? randomUUID() })
  const response = await safeFetch(url, { method: 'POST', headers: {
    Accept: 'application/json', 'Content-Type': 'application/json', 'Cache-Control': 'no-store',
    'X-UOA-App-Key': settings.appKey, 'X-UOA-Service-Assertion': assertion,
  }, body: JSON.stringify({ number: input.number }), signal: AbortSignal.timeout(10_000) },
  { fetchImpl: deps.fetchImpl, resolveHost: deps.resolveHost, maxRedirects: 0 })
  if (!response.ok) throw new SmsDomainError('UOA_CALL_ADMISSION_UNAVAILABLE', 503)
  const parsed = Admission.safeParse(await response.json())
  if (!parsed.success) throw new SmsDomainError('UOA_CALL_ADMISSION_INVALID', 502)
  const value = parsed.data
  if (value.status === 'admitted' && (value.organisationId !== input.organizationId
    || value.teamId !== input.teamId || value.callId !== input.callId
    || (input.ownerSubject && value.ownerActive !== true)
    || Date.parse(value.issuedAt) > Date.now() + 30_000 || Date.parse(value.expiresAt) <= Date.now()
    || Date.parse(value.expiresAt) > Date.now() + 5 * 60_000 + 30_000)) {
    throw new SmsDomainError('UOA_CALL_ADMISSION_INVALID', 502)
  }
  return value
}
