import { resolveUoaAssuranceReference, UoaAssuranceUnavailableError, type UoaAssuranceResolver } from '@nessie/runtime'
import { createHash, sign as signBytes, type KeyObject } from 'node:crypto'
import type { UoaBillingSubject } from './uoa-billing-client.js'

export type BillingActorSettings = {
  assuranceResolver?: UoaAssuranceResolver
  clientDomain?: string
  actorIssuer: string
  actorKey: KeyObject
  actorKeyId: string
}
const NESSIE_PRODUCT = 'nessie'
const BILLING_ACTOR_TTL_SECONDS = 45

const encodeJson = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url')

export const signBillingActor = async (
  settings: BillingActorSettings,
  subject: UoaBillingSubject,
  audience: string,
  nowSeconds: number,
  jti: string,
  nativeScope?: Readonly<Record<string, unknown>>,
): Promise<string> => {
  if (subject.assuranceCredentialId && !settings.clientDomain) {
    throw new UoaAssuranceUnavailableError('UOA_BILLING_CLIENT_SCOPE_UNAVAILABLE')
  }
  const assuranceRef = await resolveUoaAssuranceReference({ ...subject, subject: subject.userId,
    clientDomain: settings.clientDomain }, settings.assuranceResolver)
  const header = encodeJson({
    alg: 'RS256',
    kid: settings.actorKeyId,
    typ: 'JWT',
  })
  const payload = encodeJson({
    iss: settings.actorIssuer,
    aud: audience,
    sub: subject.userId,
    product: NESSIE_PRODUCT,
    organisation_id: subject.organizationId,
    team_id: subject.teamId,
    tv: subject.tokenVersion,
    ...(assuranceRef ? { assurance_ref: assuranceRef } : {}),
    iat: nowSeconds,
    exp: nowSeconds + BILLING_ACTOR_TTL_SECONDS,
    jti,
    ...(nativeScope ? { native_scope: nativeScope } : {}),
  })
  const signingInput = `${header}.${payload}`
  const signature = signBytes(
    'RSA-SHA256',
    Buffer.from(signingInput),
    settings.actorKey,
  ).toString('base64url')
  return `${signingInput}.${signature}`
}

export { signTelephoneServiceAssertion } from '@nessie/team-admin/telephone-call-admission'

export { signTelephoneSmsServiceAssertion } from '@nessie/team-admin'
