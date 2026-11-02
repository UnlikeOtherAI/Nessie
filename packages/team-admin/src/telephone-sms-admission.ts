import { createHash, createPrivateKey, randomUUID, sign as signBytes, type KeyObject } from 'node:crypto'
import { z } from 'zod'
import { getPrismaClient } from '@nessie/db'
import { safeFetch, type PinnedFetch, type ResolveHost } from '@nessie/runtime'
import { SmsDomainError } from './sms-domain.js'

export type TelephoneRoutingSettings = {
  actorIssuer: string; actorKey: KeyObject; actorKeyId: string; appKey: string; baseUrl: string
}
const encodeJson = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
const E164 = z.string().regex(/^\+[1-9][0-9]{6,14}$/)

/** Shared API/worker service configuration; no human actor or local identity record is created. */
export const loadTelephoneRoutingSettings = (env: NodeJS.ProcessEnv = process.env): TelephoneRoutingSettings => {
  try {
    const origin = (value: string) => {
      const url = new URL(value)
      if (!['https:', ...(env.NODE_ENV === 'production' ? [] : ['http:'])].includes(url.protocol)
        || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('origin')
      return url.origin
    }
    const appKey = env.UOA_SMS_CUSTOMER_LIFECYCLE_APP_KEY_NESSIE?.trim()
    if (!appKey || !/^uoa_app_[A-Za-z0-9_-]{16,}$/.test(appKey)) throw new Error('key')
    const jwk = JSON.parse(env.UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE ?? '')
    if (jwk.kty !== 'RSA' || !jwk.kid || !jwk.n || !jwk.e || !jwk.d
      || (jwk.alg && jwk.alg !== 'RS256') || (jwk.use && jwk.use !== 'sig')) throw new Error('jwk')
    return { appKey, actorKey: createPrivateKey({ format: 'jwk', key: jwk }), actorKeyId: jwk.kid,
      baseUrl: origin(env.UOA_BASE_URL ?? 'https://authentication.unlikeotherai.com'),
      actorIssuer: origin(env.NESSIE_API_PUBLIC_URL ?? 'http://localhost:5454') }
  } catch { throw new SmsDomainError('UOA_SMS_ADMISSION_UNCONFIGURED', 503) }
}

const SmsAdmission = z.union([
  z.object({ status: z.literal('admitted'), authentication: z.literal('none'),
    eligibility: z.literal('verified_team_number'), subject: z.string().min(1),
    tokenVersion: z.number().int().nonnegative(), organisationId: z.string().min(1).max(256),
    teamId: z.string().min(1).max(256), accountSid: z.string().regex(/^AC[a-fA-F0-9]{32}$/),
    messageSid: z.string().regex(/^SM[a-fA-F0-9]{32}$/), issuedAt: z.string().datetime(),
    expiresAt: z.string().datetime(), ownerActive: z.literal(true).optional() }).strict(),
  z.object({ status: z.enum(['pending', 'ambiguous', 'no_match', 'invalid', 'owner_inactive']),
    authentication: z.literal('none'), ownerActive: z.literal(true).optional() }).strict(),
])

/** A signed Twilio SMS receipt can ask UOA only for same-team routing eligibility. */
export const signTelephoneSmsServiceAssertion = (
  settings: Pick<TelephoneRoutingSettings, 'actorIssuer' | 'actorKey' | 'actorKeyId'>,
  input: {
    audience: string; organizationId: string; teamId: string
    accountSid: string; messageSid: string; number: string
    ownerSubject?: string | null; nowSeconds: number; jti: string
  },
): string => {
  const header = encodeJson({ alg: 'RS256', kid: settings.actorKeyId,
    typ: 'uoa-telephone-sms-routing+jwt' })
  const payload = encodeJson({
    iss: settings.actorIssuer, aud: input.audience, purpose: 'telephone-sms-routing',
    product: 'nessie', organisation_id: input.organizationId,
    team_id: input.teamId, account_sid: input.accountSid, message_sid: input.messageSid,
    number_digest: createHash('sha256').update(input.number).digest('hex'),
    ...(input.ownerSubject ? { owner_subject: input.ownerSubject } : {}),
    jti: input.jti, iat: input.nowSeconds, exp: input.nowSeconds + 45,
  })
  const signingInput = `${header}.${payload}`
  const signature = signBytes('RSA-SHA256', Buffer.from(signingInput),
    settings.actorKey).toString('base64url')
  return `${signingInput}.${signature}`
}


export type TelephoneSmsAdmission = z.infer<typeof SmsAdmission>
type SmsTeamScope = { organizationId: string; teamId: string }
export type ResolveSmsAdmissionScope = (input: SmsTeamScope) => Promise<SmsTeamScope | null>
const resolveSmsAdmissionScope: ResolveSmsAdmissionScope = async (input) => {
  const team = await getPrismaClient().team.findFirst({ where: {
    id: input.teamId, project: { organizationId: input.organizationId },
  }, select: { externalOrgId: true, externalTeamId: true } })
  return team?.externalOrgId && team.externalTeamId
    ? { organizationId: team.externalOrgId, teamId: team.externalTeamId } : null
}
export const createTelephoneSmsAdmission = (settings: TelephoneRoutingSettings, deps: {
  fetchImpl?: PinnedFetch; resolveHost?: ResolveHost; now?: () => number; randomId?: () => string
  resolveSmsScope?: ResolveSmsAdmissionScope
} = {}) => async (input: { organizationId: string; teamId: string;
  accountSid: string; messageSid: string; number: string; ownerSubject?: string | null
}): Promise<TelephoneSmsAdmission> => {
      const number = E164.parse(input.number)
      const accountSid = z.string().regex(/^AC[a-fA-F0-9]{32}$/).parse(input.accountSid)
      const messageSid = z.string().regex(/^SM[a-fA-F0-9]{32}$/).parse(input.messageSid)
      const organizationId = z.string().uuid().parse(input.organizationId)
      const teamId = z.string().uuid().parse(input.teamId)
      const scope = await (deps.resolveSmsScope ?? resolveSmsAdmissionScope)({ organizationId, teamId })
      if (!scope) throw new SmsDomainError('UOA_SMS_ADMISSION_SCOPE_UNAVAILABLE', 503)
      const path = '/apps/v1/nessie/phone-profile/sms-admission'
      const url = new URL(path, `${settings.baseUrl}/`)
      if (url.origin !== settings.baseUrl || url.pathname !== path || url.search || url.hash) {
        throw new SmsDomainError('UOA_SMS_ADMISSION_INVALID', 502)
      }
      const assertion = signTelephoneSmsServiceAssertion(settings, {
        audience: url.toString(), ...scope, accountSid, messageSid, number,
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
        throw new SmsDomainError('UOA_SMS_ADMISSION_UNAVAILABLE', 503)
      }
      if (!response.ok) throw new SmsDomainError('UOA_SMS_ADMISSION_UNAVAILABLE', 503)
      const parsed = SmsAdmission.safeParse(await response.json())
      if (!parsed.success) throw new SmsDomainError('UOA_SMS_ADMISSION_INVALID', 502)
      const result = parsed.data
      if (result.status === 'admitted' && (result.organisationId !== scope.organizationId
        || result.teamId !== scope.teamId
        || result.accountSid.toLowerCase() !== accountSid.toLowerCase()
        || result.messageSid.toLowerCase() !== messageSid.toLowerCase()
        || (input.ownerSubject && result.ownerActive !== true)
        || Date.parse(result.issuedAt) > Date.now() + 30_000
        || Date.parse(result.expiresAt) <= Date.now()
        || Date.parse(result.expiresAt) > Date.now() + 60_000)) {
        throw new SmsDomainError('UOA_SMS_ADMISSION_INVALID', 502)
      }
      // Only a response bound to the UOA scope can become local routing evidence.
      return result.status === 'admitted' ? { ...result, organisationId: organizationId, teamId } : result
}
