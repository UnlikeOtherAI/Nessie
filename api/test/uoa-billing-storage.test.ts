import assert from 'node:assert/strict'
import test from 'node:test'
import type { StorageManagerV1 } from '@unlikeotherai/billing-statement-protocol'
import { getUoaBillingStorage, setupUoaBillingStorage, recoverUoaBillingStorage } from '../src/services/uoa-billing-storage.js'
import { actorContext, env, prisma, subjectBody } from './uoa-billing-statement-fixtures.js'

const now = Date.parse('2026-10-13T12:00:00.000Z')
const manager: StorageManagerV1 = { schema_version: 1, product: 'nessie', organisation_id: 'uoa-org',
  subject: { team_id: 'uoa-team', user_id: 'uoa-user' }, can_manage: true, state: 'setup_available',
  setup: { unit_amount_minor: '999', currency: 'EUR', block_bytes: '1000000000000', cadence: 'month',
    current_cycle_proration_minor: '0', consent_text: 'Synthetic authorized storage terms',
    consent_version: 'company-storage-auto-expansion-v1', action: { method: 'POST', path: '/billing/v1/storage/mandate',
      body: { ...subjectBody, catalog_id: 'immutable-catalog', consent_version: 'company-storage-auto-expansion-v1', accepted: true } as never } },
  mandate: null, subscription: null, pending_expansion: null,
  payment_recoveries: ['first', 'second'].map(id => ({ incident_id: id, invoice_id: `invoice-${id}`,
    invoice_url: `https://invoice.stripe.com/i/${id}`, invoice_amount_minor: '999', invoice_currency: 'EUR',
    grace_ends_at: '2026-10-14T12:00:00.000Z' })),
  observed_at: new Date(now).toISOString(), valid_until: new Date(now + 60_000).toISOString() }
const requests: Array<{ body: unknown; path: string; key: string | null }> = []
const source = (value: unknown, result: unknown = null, noStore = true) => ({
  env: { ...env, UOA_SMS_CUSTOMER_LIFECYCLE_APP_KEY_NESSIE: `uoa_app_${'s'.repeat(32)}` },
  now: () => now / 1000,
  fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname
    requests.push({ path, body: JSON.parse(String(init?.body)), key: new Headers(init?.headers).get('X-UOA-App-Key') })
    return new Response(JSON.stringify(path === '/billing/v1/storage' ? value : result),
      { headers: noStore ? { 'Cache-Control': 'private, no-store' } : {} })
  }) as typeof fetch,
})

test('storage read preserves every unresolved invoice and exact lifecycle authority; member has no financial fields', async () => {
  requests.length = 0
  const actual = await getUoaBillingStorage(prisma() as never, actorContext as never, source(manager))
  assert.deepEqual(actual, manager)
  assert.equal(requests[0]?.key, `uoa_app_${'s'.repeat(32)}`)
  assert.deepEqual(requests[0]?.body, subjectBody)
  const member = { schema_version: 1, product: 'nessie', organisation_id: 'uoa-org', subject: manager.subject,
    can_manage: false, setup: null }
  assert.deepEqual(await getUoaBillingStorage(prisma() as never, actorContext as never, source(member)), member)
  await assert.rejects(getUoaBillingStorage(prisma() as never, actorContext as never,
    source({ ...member, payment_recoveries: manager.payment_recoveries })))
})

test('storage rejects expired, overlong, cacheable, cross-subject and unsafe invoice projections', async () => {
  for (const value of [{ ...manager, product: 'other' }, { ...manager, organisation_id: 'other' },
    { ...manager, subject: { ...manager.subject, user_id: 'other' } },
    { ...manager, subject: { ...manager.subject, team_id: 'other' } },
    { ...manager, valid_until: new Date(now).toISOString() },
    { ...manager, valid_until: new Date(now + 60_001).toISOString() },
    { ...manager, payment_recoveries: [{ ...manager.payment_recoveries[0], invoice_url: 'https://evil.example.test/' }] }]) {
    await assert.rejects(getUoaBillingStorage(prisma() as never, actorContext as never, source(value)))
  }
  await assert.rejects(getUoaBillingStorage(prisma() as never, actorContext as never, source(manager, null, false)))
})

test('explicit storage consent refetches and relays only the exact frozen catalog action', async () => {
  requests.length = 0
  const result = { schema_version: 1, product: 'nessie', organisation_id: 'uoa-org', mandate_id: 'mandate',
    state: 'open', url: 'https://checkout.stripe.com/c/pay/synthetic', expires_at: new Date(now + 3_600_000).toISOString() }
  assert.deepEqual(await setupUoaBillingStorage(prisma() as never, actorContext as never,
    { catalogId: 'immutable-catalog', consentVersion: 'company-storage-auto-expansion-v1', accepted: true },
    source(manager, result)), result)
  assert.deepEqual(requests.map(request => request.path), ['/billing/v1/storage', '/billing/v1/storage/mandate'])
  assert.deepEqual(requests[1]?.body, manager.setup?.action.body)
  const before = requests.length
  await assert.rejects(setupUoaBillingStorage(prisma() as never, actorContext as never,
    { catalogId: 'changed-catalog', consentVersion: 'company-storage-auto-expansion-v1', accepted: true }, source(manager, result)))
  assert.equal(requests.length, before + 1, 'a changed consent never sends a new setup request')
})

test('terminal storage recovery rechecks the exact expansion and never treats a result as access restoration', async () => {
  const storage = { ...manager, pending_expansion: { id: 'expansion', state: 'payment_failed', required_blocks: 1,
    invoice_id: null, invoice_url: null, invoice_amount_minor: null, invoice_currency: null, grace_ends_at: null,
    recovery_action: { method: 'POST', path: '/billing/v1/storage/recover', body: { ...subjectBody, expansion_id: 'expansion' } } } }
  const result = { schema_version: 1, product: 'nessie', organisation_id: 'uoa-org', expansion_id: 'expansion',
    attempt_id: 'attempt', state: 'payment_pending' }
  assert.deepEqual(await recoverUoaBillingStorage(prisma() as never, actorContext as never, 'expansion', source(storage, result)), result)
  await assert.rejects(recoverUoaBillingStorage(prisma() as never, actorContext as never, 'other', source(storage, result)))
})
