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

/** Telephone assertions bind one provider-authenticated call without impersonating a member. */
export const signTelephoneServiceAssertion = (
  settings: BillingActorSettings,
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
    product: NESSIE_PRODUCT, organisation_id: input.organizationId,
    team_id: input.teamId, call_id: input.callId,
    number_digest: createHash('sha256').update(input.number).digest('hex'),
    ...(input.ownerSubject ? { owner_subject: input.ownerSubject } : {}),
    jti: input.jti, iat: input.nowSeconds, exp: input.nowSeconds + BILLING_ACTOR_TTL_SECONDS,
  })
  const signingInput = `${header}.${payload}`
  const signature = signBytes('RSA-SHA256', Buffer.from(signingInput),
    settings.actorKey).toString('base64url')
  return `${signingInput}.${signature}`
}

/** A signed Twilio SMS receipt can ask UOA only for same-team routing eligibility. */
export const signTelephoneSmsServiceAssertion = (
  settings: BillingActorSettings,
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
    product: NESSIE_PRODUCT, organisation_id: input.organizationId,
    team_id: input.teamId, account_sid: input.accountSid, message_sid: input.messageSid,
    number_digest: createHash('sha256').update(input.number).digest('hex'),
    ...(input.ownerSubject ? { owner_subject: input.ownerSubject } : {}),
    jti: input.jti, iat: input.nowSeconds, exp: input.nowSeconds + BILLING_ACTOR_TTL_SECONDS,
  })
  const signingInput = `${header}.${payload}`
  const signature = signBytes('RSA-SHA256', Buffer.from(signingInput),
    settings.actorKey).toString('base64url')
  return `${signingInput}.${signature}`
}
