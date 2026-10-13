import assert from 'node:assert/strict'
import test from 'node:test'
import { generateKeyPairSync, verify } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { productEntitlementMemberV1Fixture } from '@unlikeotherai/billing-statement-protocol'
import {
  assertCompanyHistoryReadable, companyCanReadHistory, companyMessageHistoryWhere,
  companyHistorySql, resolveCompanyHistoryPolicy,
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
  seats: { ...productEntitlementMemberV1Fixture.seats, admitted: false },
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
  assert.ok(companyCanReadHistory(policy, new Date('2026-09-29T12:00:00.000Z'), now))
  assert.ok(!companyCanReadHistory(policy, new Date('2026-09-29T11:59:59.999Z'), now))
})

test('private at-cost and active trial access use authoritative full access without any positive price', async () => {
  for (const standing of ['private_at_cost', 'trial']) {
    const value = { ...background(true), standing }
    const policy = await resolveCompanyHistoryPolicy(prisma(), 'local-company', transport(async () => response(value)))
    assert.equal(policy.kind, 'full')
    assert.ok(companyCanReadHistory(policy, new Date('2020-01-01T00:00:00.000Z'), now))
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
  assert.doesNotThrow(() => assertCompanyHistoryReadable(recovered, older, now))
  const stillFree = await resolveCompanyHistoryPolicy(prisma(), 'local-company', transport(async () => response(background())))
  assert.throws(() => assertCompanyHistoryReadable(stillFree, older, now), { code: 'HISTORY_NOT_AVAILABLE' })
})

test('an unbound local install is not assigned hosted commercial policy', async () => {
  const policy = await resolveCompanyHistoryPolicy(prisma(null), 'local-company', { env: {} })
  assert.deepEqual(policy, { kind: 'local', since: null })
})

test('a resolved full receipt expires inside a long request without extending any history predicate', async () => {
  const policy = await resolveCompanyHistoryPolicy(prisma(), 'local-company', transport(async () => response(background(true))))
  const expiredAt = Date.parse(productEntitlementMemberV1Fixture.valid_until)
  const old = new Date('2020-01-01T00:00:00.000Z')
  assert.ok(companyCanReadHistory(policy, old, now))
  assert.equal(companyCanReadHistory(policy, old, expiredAt), false)
  const since = new Date(expiredAt - 14 * 24 * 60 * 60_000)
  assert.deepEqual(companyMessageHistoryWhere(policy, expiredAt), { createdAt: { gte: since } })
  assert.deepEqual(companyHistorySql(policy, 'm.created_at', expiredAt).values, [since])
  assert.throws(() => assertCompanyHistoryReadable(policy, old, expiredAt), { code: 'HISTORY_ACCESS_UNAVAILABLE' })
  assert.ok(companyCanReadHistory(policy, new Date(expiredAt), expiredAt))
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

test('human assertions bind the exact endpoint, company, team, subject and epoch; receipts never cross subjects', async () => {
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const memberEnv = { ...env, NESSIE_API_PUBLIC_URL: 'https://product.example.test',
    UOA_ENTITLEMENT_APP_KEY_NESSIE: 'uoa_app_synthetic_member_key_123456',
    UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE: JSON.stringify({ ...keys.privateKey.export({ format: 'jwk' }), kid: 'test' }) }
  const subject = { organizationId: 'synthetic-company', teamId: 'synthetic-team',
    userId: 'synthetic-person', tokenVersion: 7 }
  const claims: Array<Record<string, unknown>> = []
  let manager = false
  const client = createCommercialClient({ ...transport(async (url, init) => {
    const headers = new Headers(init?.headers)
    assert.equal(headers.get('X-UOA-App-Key'), memberEnv.UOA_ENTITLEMENT_APP_KEY_NESSIE)
    const jwt = headers.get('X-UOA-Actor')!.split('.')
    assert.ok(verify('RSA-SHA256', Buffer.from(`${jwt[0]}.${jwt[1]}`), keys.publicKey,
      Buffer.from(jwt[2]!, 'base64url')))
    const claim = JSON.parse(Buffer.from(jwt[1]!, 'base64url').toString()) as Record<string, unknown>
    assert.equal(claim.aud, String(url))
    assert.equal(claim.iss, memberEnv.NESSIE_API_PUBLIC_URL)
    assert.equal(claim.organisation_id, subject.organizationId)
    claims.push(claim)
    return response({ ...(manager ? { ...background(true), viewer: 'manager' } : productEntitlementMemberV1Fixture),
      subject: { team_id: claim.team_id, user_id: claim.sub } })
  }), env: memberEnv })
  assert.equal((await client.entitlement(subject.organizationId, subject)).viewer, 'member')
  await client.entitlement(subject.organizationId, subject)
  assert.equal(claims.length, 1)
  manager = true
  assert.equal((await client.entitlement(subject.organizationId, { ...subject, tokenVersion: 8 })).viewer, 'manager')
  await client.entitlement(subject.organizationId, { ...subject, userId: 'second-person' })
  await client.entitlement(subject.organizationId, { ...subject, teamId: 'second-team' })
  assert.deepEqual(claims.map(claim => [claim.sub, claim.team_id, claim.tv]), [
    ['synthetic-person', 'synthetic-team', 7], ['synthetic-person', 'synthetic-team', 8],
    ['second-person', 'synthetic-team', 7], ['synthetic-person', 'second-team', 7],
  ])
  await assert.rejects(client.entitlement('other-company', subject))
  assert.equal(claims.length, 4, 'Invalid subject binding is refused before transport.')
})

test('human receipt mismatch, background viewer, missing no-store and HTTP refusal never produce an entitlement', async () => {
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const subject = { organizationId: 'synthetic-company', teamId: 'synthetic-team',
    userId: 'synthetic-person', tokenVersion: 1 }
  const memberEnv = { ...env, UOA_ENTITLEMENT_APP_KEY_NESSIE: 'uoa_app_synthetic_member_key_123456',
    UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE: JSON.stringify({ ...keys.privateKey.export({ format: 'jwk' }), kid: 'test' }) }
  for (const rejected of [
    response(background(true)), response({ ...productEntitlementMemberV1Fixture, subject: null }),
    response({ ...productEntitlementMemberV1Fixture, subject: { team_id: 'wrong-team', user_id: subject.userId } }),
    response({ ...productEntitlementMemberV1Fixture, subject: { team_id: subject.teamId, user_id: 'wrong-person' } }),
    response({ ...productEntitlementMemberV1Fixture, valid_until: new Date(now).toISOString() }),
    new Response(JSON.stringify(productEntitlementMemberV1Fixture)),
    new Response('{}', { status: 403 }),
  ]) {
    const client = createCommercialClient({ ...transport(async () => rejected), env: memberEnv })
    await assert.rejects(client.entitlement(subject.organizationId, subject))
  }
})
