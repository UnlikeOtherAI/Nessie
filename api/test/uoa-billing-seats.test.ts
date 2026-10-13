import assert from 'node:assert/strict'
import test from 'node:test'
import type { SeatPlansManagerV1 } from '@unlikeotherai/billing-statement-protocol'
import { getUoaBillingSeats, checkoutUoaBillingSeats } from '../src/services/uoa-billing-seats.js'
import { actorContext, env, prisma, subjectBody } from './uoa-billing-statement-fixtures.js'

const now = Date.parse('2026-10-13T12:00:00.000Z')
const manager: SeatPlansManagerV1 = { schema_version: 1, product: 'nessie', organisation_id: 'uoa-org',
  subject: { team_id: 'uoa-team', user_id: 'uoa-user' }, can_manage: true, state: 'available', current_human_count: 3,
  agreements: [], usage: { currency: 'USD', payment_mode: 'prepaid', terms_collectible: false,
    effective_at: null, pending_effective_at: null },
  offers: [{ id: 'immutable-standard', name: 'Standard', unit_amount_minor: '299', currency: 'EUR',
    cadence: 'month', charge_basis: 'per_human', policy: 'automatic', timing: 'prorated',
    usage_currency: 'USD', usage_payment_mode: 'prepaid', usage_markup_bps: 3000,
    terms_version: 'company-standard-seat-v1', consent_text: 'Synthetic exact Standard consent',
    action: { method: 'POST', path: '/billing/v1/seats/checkout', body: {
      ...subjectBody, offer_id: 'immutable-standard', terms_version: 'company-standard-seat-v1', accepted: true } as never } }],
  observed_at: new Date(now).toISOString(), valid_until: new Date(now + 60_000).toISOString() }

const source = (value: unknown, result: unknown = null, noStore = true) => {
  const requests: Array<{ path: string; body: unknown; key: string | null }> = []
  return { requests, deps: {
    env: { ...env, UOA_SMS_CUSTOMER_LIFECYCLE_APP_KEY_NESSIE: `uoa_app_${'s'.repeat(32)}` }, now: () => now / 1000,
    fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input)).pathname
      requests.push({ path, body: JSON.parse(String(init?.body)), key: new Headers(init?.headers).get('X-UOA-App-Key') })
      return new Response(JSON.stringify(path === '/billing/v1/seats' ? value : result),
        { headers: noStore ? { 'Cache-Control': 'private, no-store' } : {} })
    }) as typeof fetch,
  } }
}

test('Standard seats read uses lifecycle authority and the member projection contains no offers or financial details', async () => {
  const fixture = source(manager)
  assert.deepEqual(await getUoaBillingSeats(prisma() as never, actorContext as never, fixture.deps), manager)
  assert.equal(fixture.requests[0]?.key, `uoa_app_${'s'.repeat(32)}`)
  assert.deepEqual(fixture.requests[0]?.body, subjectBody)
  const member = { schema_version: 1, product: 'nessie', organisation_id: 'uoa-org',
    subject: manager.subject, can_manage: false }
  assert.deepEqual(await getUoaBillingSeats(prisma() as never, actorContext as never, source(member).deps), member)
  await assert.rejects(getUoaBillingSeats(prisma() as never, actorContext as never,
    source({ ...member, offers: manager.offers }).deps))
})

test('Standard seats refuses unbound, stale, overlong and cacheable manager projections', async () => {
  for (const value of [{ ...manager, product: 'other' }, { ...manager, organisation_id: 'other' },
    { ...manager, subject: { ...manager.subject, user_id: 'other' } },
    { ...manager, subject: { ...manager.subject, team_id: 'other' } },
    { ...manager, valid_until: new Date(now).toISOString() },
    { ...manager, valid_until: new Date(now + 60_001).toISOString() }]) {
    await assert.rejects(getUoaBillingSeats(prisma() as never, actorContext as never, source(value).deps))
  }
  await assert.rejects(getUoaBillingSeats(prisma() as never, actorContext as never, source(manager, null, false).deps))
})

test('Standard checkout refetches and relays the frozen offer; opening checkout does not grant access', async () => {
  const result = { schema_version: 1, product: 'nessie', organisation_id: 'uoa-org', checkout_id: 'checkout',
    state: 'open', url: 'https://checkout.stripe.com/c/pay/synthetic', expires_at: new Date(now + 3_600_000).toISOString() }
  const fixture = source(manager, result)
  const input = { offerId: 'immutable-standard', termsVersion: 'company-standard-seat-v1', accepted: true } as const
  assert.deepEqual(await checkoutUoaBillingSeats(prisma() as never, actorContext as never, input, fixture.deps), result)
  assert.deepEqual(fixture.requests.map(request => request.path), ['/billing/v1/seats', '/billing/v1/seats/checkout'])
  assert.deepEqual(fixture.requests[1]?.body, manager.offers[0]?.action.body)
  const changed = source(manager, result)
  await assert.rejects(checkoutUoaBillingSeats(prisma() as never, actorContext as never,
    { ...input, offerId: 'unpublished' }, changed.deps))
  assert.equal(changed.requests.length, 1)
  for (const invalid of [{ ...result, organisation_id: 'other' }, { ...result, url: 'https://evil.example.test' },
    { ...result, expires_at: new Date(now).toISOString() }]) {
    await assert.rejects(checkoutUoaBillingSeats(prisma() as never, actorContext as never, input, source(manager, invalid).deps))
  }
})
