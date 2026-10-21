import { sign as signBytes, type KeyObject } from 'node:crypto'
import type { UoaBillingSubject } from './uoa-billing-client.js'

export type BillingActorSettings = {
  actorIssuer: string
  actorKey: KeyObject
  actorKeyId: string
}
const NESSIE_PRODUCT = 'nessie'
const BILLING_ACTOR_TTL_SECONDS = 45

const encodeJson = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url')

export const signBillingActor = (
  settings: BillingActorSettings,
  subject: UoaBillingSubject,
  audience: string,
  nowSeconds: number,
  jti: string,
  nativeScope?: Readonly<Record<string, unknown>>,
): string => {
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
