import test from 'node:test'
import assert from 'node:assert/strict'
import { createCommercialClient, CommercialAuthorityUnavailable } from '../src/uoa-commercial-client.js'
import { productEntitlementMemberV1Fixture } from '@unlikeotherai/billing-statement-protocol'

const now = Date.parse('2026-10-13T12:00:00Z')
const org = 'synthetic-company'
const reply = (value: unknown) => new Response(JSON.stringify(value), {
  headers: { 'Cache-Control': 'private, no-store' },
})
const client = (value: unknown) => createCommercialClient({ env: {
  UOA_BASE_URL: 'https://authority.example.test', UOA_COMMERCIAL_WORKER_APP_KEY_NESSIE: 'uoa_app_test_commercial_key_12345',
}, resolveHost: async () => ['8.8.8.8'], now: () => now, fetchImpl: async () => reply(value) })

test('phone authority refuses stale, long-lived, wrong-resource context and null authorized bindings', async () => {
  const verdict = { schema_version: 1, product: 'nessie', organisation_id: org, incident_id: 'incident',
    resource_id: 'resource', account_sid: `AC${'1'.repeat(32)}`, phone_number_sid: `PN${'2'.repeat(32)}`,
    authorized: true, valid_until: new Date(now + 10_000).toISOString() }
  assert.equal((await client(verdict).phoneRelease(org, 'incident')).authorized, true)
  for (const patch of [ { product: 'other' }, { organisation_id: 'other' }, { incident_id: 'other' },
    { valid_until: new Date(now).toISOString() }, { valid_until: new Date(now + 10_001).toISOString() },
    { account_sid: null }, { phone_number_sid: null } ]) {
    await assert.rejects(client({ ...verdict, ...patch }).phoneRelease(org, 'incident'), CommercialAuthorityUnavailable)
  }
})

test('ack and observation accept exact durable producer response shapes only', async () => {
  const acknowledgement = { product: 'nessie', organisation_id: org, event_id: 'event',
    recipient_user_id: 'owner', channel: 'alert' as const, receipt_id: 'receipt' }
  await client({ accepted: true }).acknowledge(acknowledgement)
  for (const value of [null, {}, { accepted: false }, { accepted: true, email_delivered: true }]) {
    await assert.rejects(client(value).acknowledge(acknowledgement), CommercialAuthorityUnavailable)
  }
  const observation = { product: 'nessie', organisation_id: org, observation_id: 'observation', revision: '7',
    observed_at: new Date(now).toISOString(), measurement_version: 'nessie-logical-content-v1',
    blob_bytes: '100', database_bytes: '200' }
  await client({ accepted: true, superseded: false, revision: '7' }).observeStorage(observation)
  await client({ accepted: true, superseded: true, revision: '8' }).observeStorage(observation)
  await assert.rejects(client({ accepted: true, superseded: false, revision: '6' }).observeStorage(observation),
    CommercialAuthorityUnavailable)
})

test('trial and grace receipts never pass a known future commercial boundary', async () => {
  const background = { ...productEntitlementMemberV1Fixture, organisation_id: org,
    seats: { ...productEntitlementMemberV1Fixture.seats, admitted: false },
    viewer: 'background', subject: null, standing: 'trial', platform_fees_waived: true,
    third_party_costs_payable: true, dunning: null,
    observed_at: new Date(now).toISOString(), valid_until: new Date(now + 60_000).toISOString(),
    trial_ends_at: new Date(now + 10_000).toISOString(),
  }
  await assert.rejects(client(background).entitlement(org), CommercialAuthorityUnavailable)
  const dunning = { incident_id: 'incident', category: 'storage', failed_at: new Date(now - 86400_000).toISOString(),
    grace_ends_at: new Date(now + 10_000).toISOString(), billing_timezone: 'UTC' }
  await assert.rejects(client({ ...background, trial_ends_at: null, standing: 'grace', dunning }).entitlement(org),
    CommercialAuthorityUnavailable)
  assert.equal((await client({ ...background, trial_ends_at: null, standing: 'restricted',
    dunning: { ...dunning, grace_ends_at: new Date(now - 1).toISOString() },
  }).entitlement(org)).viewer, 'background', 'historical expired incident dates do not invalidate restricted reads')
})

test('organization invalidation fences a late pending read without clearing other completed companies', async () => {
  const background = (organizationId: string, full = false) => ({ ...productEntitlementMemberV1Fixture,
    seats: { ...productEntitlementMemberV1Fixture.seats, admitted: false },
    organisation_id: organizationId, viewer: 'background', subject: null,
    standing: full ? 'subscribed' : 'free', platform_fees_waived: false, third_party_costs_payable: true,
    dunning: null, access: full ? 'full' : 'limited', full_access: full, history_window_days: full ? null : 14,
  })
  let reads = 0, delayed: (() => void) | undefined
  const c = createCommercialClient({ env: {
    UOA_BASE_URL: 'https://authority.example.test', UOA_COMMERCIAL_WORKER_APP_KEY_NESSIE: 'uoa_app_test_commercial_key_12345',
  }, now: () => now, resolveHost: async () => ['8.8.8.8'], fetchImpl: async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as { organisation_id: string }
    reads++
    if (reads === 2) await new Promise<void>(done => { delayed = done })
    return reply(background(body.organisation_id, reads > 2))
  } })
  await c.entitlement('other')
  const pending = c.entitlement(org)
  while (!delayed) await new Promise(done => setTimeout(done, 0))
  c.invalidateOrganizationReceipts(org)
  delayed()
  await pending
  assert.equal((await c.entitlement(org)).full_access, true)
  await c.entitlement('other')
  assert.equal(reads, 3)
})
