import { createUoaBillingSubjectBody, invalidUoaBillingResponse, type UoaBillingClient } from './uoa-billing-client.js'

type ScopedProjection = { product: string; organisation_id: string;
  subject: { team_id: string; user_id: string }; can_manage: boolean; observed_at?: string; valid_until?: string }

/** Shared scope and receipt boundary for company billing's independent product doorways. */
export const loadUoaCompanyBillingRead = async <T extends ScopedProjection>(client: UoaBillingClient,
  path: string, validate: (value: unknown) => value is T, now = Date.now): Promise<T> => {
  const value = await client.post(path, createUoaBillingSubjectBody(client.subject))
  if (!validate(value) || value.product !== 'nessie' || value.organisation_id !== client.subject.organizationId
    || value.subject.team_id !== client.subject.teamId || value.subject.user_id !== client.subject.userId) {
    return invalidUoaBillingResponse('an invalid company billing projection')
  }
  if (value.can_manage) {
    const receivedAt = now()
    const observed = Date.parse(value.observed_at ?? '')
    const expires = Date.parse(value.valid_until ?? '')
    if (!Number.isFinite(observed) || !Number.isFinite(expires) || observed > receivedAt
      || expires <= receivedAt || expires - receivedAt > 60_000 || expires <= observed) {
      return invalidUoaBillingResponse('an expired company billing projection')
    }
  }
  return value
}
