import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { productEntitlementMemberV1Fixture } from '@unlikeotherai/billing-statement-protocol'
import {
  assertCompanyHistoryReadable, companyCanReadHistory, resolveCompanyHistoryPolicy,
} from '../src/company-history.js'
import { createCommercialClient } from '../src/uoa-commercial-client.js'
import type { PinnedFetch } from '../src/url-safety.js'

const now = Date.parse('2026-10-13T12:00:00.000Z')
const env = { UOA_BASE_URL: 'https://authority.example.test', UOA_COMMERCIAL_WORKER_APP_KEY_NESSIE:
  'uoa_app_synthetic_commercial_key_12345', UOA_DOMAIN: 'authority.example.test' }
const prisma = (externalOrgId: string | null = 'synthetic-company') => ({
  organization: { findUnique: async () => ({ externalOrgId }) },
}) as unknown as Pick<PrismaClient, 'organization'>
const background = (full = false) => ({
  ...productEntitlementMemberV1Fixture, viewer: 'background', subject: null,
  access: full ? 'full' : 'limited', full_access: full, history_window_days: full ? null : 14,
  standing: full ? 'private_at_cost' : 'free', platform_fees_waived: full, third_party_costs_payable: true,
  dunning: null,
})
const response = (value: unknown): Response => new Response(JSON.stringify(value), {
  status: 200, headers: { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' },
})
const transport = (read: PinnedFetch) => ({ env, fetchImpl: read,
  now: () => now, resolveHost: async () => ['8.8.8.8'] })

test('confirmed free company hides only old history at the exact fourteen-day boundary', async () => {
  const policy = await resolveCompanyHistoryPolicy(prisma(), 'local-company', transport(async () => response(background())))
  assert.equal(policy.kind, 'limited')
  assert.equal(policy.since?.toISOString(), '2026-09-29T12:00:00.000Z')
  assert.ok(companyCanReadHistory(policy, new Date('2026-09-29T12:00:00.000Z')))
  assert.ok(!companyCanReadHistory(policy, new Date('2026-09-29T11:59:59.999Z')))
})

test('private at-cost and active trial access use authoritative full access without any positive price', async () => {
  for (const standing of ['private_at_cost', 'trial']) {
    const value = { ...background(true), standing }
    const policy = await resolveCompanyHistoryPolicy(prisma(), 'local-company', transport(async () => response(value)))
    assert.equal(policy.kind, 'full')
    assert.ok(companyCanReadHistory(policy, new Date('2020-01-01T00:00:00.000Z')))
  }
})

test('outage preserves recent chat, reports older reads unavailable, and paid recovery restores the same row', async () => {
  const older = new Date('2026-08-01T00:00:00.000Z')
  const unavailable = await resolveCompanyHistoryPolicy(prisma(), 'local-company', transport(async () => {
    throw new Error('synthetic outage')
  }))
  assert.equal(unavailable.kind, 'unavailable')
  assert.ok(companyCanReadHistory(unavailable, new Date(now)))
  assert.throws(() => assertCompanyHistoryReadable(unavailable, older), { code: 'HISTORY_ACCESS_UNAVAILABLE' })
  const recovered = await resolveCompanyHistoryPolicy(prisma(), 'local-company', transport(async () => response(background(true))))
  assert.doesNotThrow(() => assertCompanyHistoryReadable(recovered, older))
  const stillFree = await resolveCompanyHistoryPolicy(prisma(), 'local-company', transport(async () => response(background())))
  assert.throws(() => assertCompanyHistoryReadable(stillFree, older), { code: 'HISTORY_NOT_AVAILABLE' })
})

test('an unbound local install is not assigned hosted commercial policy', async () => {
  const policy = await resolveCompanyHistoryPolicy(prisma(null), 'local-company', { env: {} })
  assert.deepEqual(policy, { kind: 'local', since: null })
})

test('read receipts deduplicate in flight, expire exactly and invalidate after key changes', async () => {
  let clock = now
  let calls = 0
  let unlock: (() => void) | undefined
  const barrier = new Promise<void>(resolve => { unlock = resolve })
  const settings = { ...env }
  const client = createCommercialClient({ ...transport(async () => {
    calls += 1
    if (calls === 1) await barrier
    return response({ ...background(true), observed_at: new Date(clock).toISOString(),
      valid_until: new Date(clock + 60_000).toISOString() })
  }), env: settings, now: () => clock })
  const first = client.entitlement('synthetic-company')
  const second = client.entitlement('synthetic-company')
  unlock?.()
  await Promise.all([first, second])
  assert.equal(calls, 1)
  await client.entitlement('synthetic-company')
  assert.equal(calls, 1)
  clock += 60_000
  await client.entitlement('synthetic-company')
  assert.equal(calls, 2)
  settings.UOA_COMMERCIAL_WORKER_APP_KEY_NESSIE = 'uoa_app_other_synthetic_worker_key_123'
  await client.entitlement('synthetic-company')
  assert.equal(calls, 3)
})

test('expired, cross-company or internally inconsistent authority cannot unlock old history', async () => {
  for (const value of [{ ...background(true), valid_until: new Date(now).toISOString() },
    { ...background(true), organisation_id: 'another-company' },
    { ...background(true), history_window_days: 14 }]) {
    const policy = await resolveCompanyHistoryPolicy(prisma(), 'local-company', transport(async () => response(value)))
    assert.equal(policy.kind, 'unavailable')
  }
})
