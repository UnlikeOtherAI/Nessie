import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import cookie from '@fastify/cookie'
import Fastify from 'fastify'

import { registerAuthRefreshRoute } from '../src/routes/auth-refresh.js'
import { issueTenantSessionHandoff, matchesLiveTenantHandoff,
  verifyTenantSessionHandoff, type TenantSessionHandoff } from '../src/services/tenant-session-handoff.js'

const SECRET = 'tenant-handoff-test-secret'
const TARGET = 'https://design.acme.nessie.works'
const SLOT = '0123456789abcdef'
const BASE = {
  accountSlot: SLOT, familyId: '11111111-1111-4111-8111-111111111111',
  sessionId: '22222222-2222-4222-8222-222222222222', targetOrigin: TARGET,
  tokenVersion: 4, userId: '33333333-3333-4333-8333-333333333333',
}
const proof = (): TenantSessionHandoff => verifyTenantSessionHandoff(
  issueTenantSessionHandoff(BASE, SECRET), SECRET, TARGET,
)!
const fake = (overrides: {
  ended?: boolean; record?: Partial<TenantSessionHandoff>; revoked?: boolean; version?: number
} = {}) => ({
  refreshToken: {
    findUnique: async () => ({ ...BASE, ...overrides.record }),
    findFirst: async () => overrides.ended ? null : { id: 'live' },
  },
  authSession: { findUnique: async () => ({ revokedAt: overrides.revoked ? new Date() : null }) },
  user: { findUnique: async () => ({ tokenVersion: overrides.version ?? BASE.tokenVersion }) },
}) as unknown as PrismaClient

test('handoff is purpose-separated, signed, expiring, and bound to the exact origin', () => {
  const issued = issueTenantSessionHandoff(BASE, SECRET, 1_000_000)
  assert.equal(verifyTenantSessionHandoff(issued, SECRET, TARGET, 1_059_000)?.accountSlot, SLOT)
  assert.equal(verifyTenantSessionHandoff(issued, SECRET, TARGET, 1_060_000), null)
  assert.equal(verifyTenantSessionHandoff(issued, SECRET, 'https://other.acme.nessie.works', 1_001_000), null)
  assert.equal(verifyTenantSessionHandoff(issued, SECRET, `${TARGET}/`, 1_001_000), null)
  assert.equal(verifyTenantSessionHandoff(issued, 'other-secret', TARGET, 1_001_000), null)
  assert.equal(verifyTenantSessionHandoff(`${issued}x`, SECRET, TARGET, 1_001_000), null)
  assert.equal(verifyTenantSessionHandoff(`e30.${issued}`, SECRET, TARGET, 1_001_000), null)
})

test('a live named-cookie family matches, including an ordinary rotated descendant', async () => {
  assert.equal(await matchesLiveTenantHandoff(fake(), proof(), 'synthetic-cookie'), true)
})

test('wrong user, session, family, revocation epoch or ended family cannot redeem', async () => {
  for (const record of [
    { familyId: '44444444-4444-4444-8444-444444444444' },
    { sessionId: '44444444-4444-4444-8444-444444444444' },
    { userId: '44444444-4444-4444-8444-444444444444' },
  ]) assert.equal(await matchesLiveTenantHandoff(fake({ record }), proof(), 'cookie'), false)
  assert.equal(await matchesLiveTenantHandoff(fake({ version: 5 }), proof(), 'cookie'), false)
  assert.equal(await matchesLiveTenantHandoff(fake({ revoked: true }), proof(), 'cookie'), false)
  assert.equal(await matchesLiveTenantHandoff(fake({ ended: true }), proof(), 'cookie'), false)
})

test('refresh selects only the signed slot and refuses missing/wrong cookies before rotation', async () => {
  let rotations = 0
  const prisma = fake({ record: { familyId: '44444444-4444-4444-8444-444444444444' } })
  prisma.$transaction = (async () => { rotations += 1; throw new Error('unexpected rotation') }) as never
  const app = Fastify({ logger: false })
  await app.register(cookie)
  registerAuthRefreshRoute(app, {
    authSecret: SECRET, config: { mode: 'selfHosted', auth: {}, api: { rateLimit: {} } },
    allowedCorsOrigins: new Set(['https://app.nessie.works']), teamHostBaseDomain: 'nessie.works',
    parseHeaderValue: (value: string) => value, prisma,
    rateLimiter: { guard: async () => ({ allowed: true }) },
  } as never)
  try {
    const handoff = issueTenantSessionHandoff(BASE, SECRET)
    for (const headers of [
      { origin: TARGET, cookie: 'nessie_refresh_fedcba9876543210=other-account' },
      { origin: TARGET, cookie: `nessie_refresh_${SLOT}=wrong-family` },
      { origin: 'https://other.acme.nessie.works', cookie: `nessie_refresh_${SLOT}=cookie` },
      { cookie: `nessie_refresh_${SLOT}=cookie` },
    ]) {
      const response = await app.inject({ method: 'POST', url: '/api/auth/refresh', headers, payload: { handoff } })
      assert.equal(response.statusCode, 401)
      assert.equal(response.headers['set-cookie'], undefined, 'a refused proof cannot clear another account')
    }
    assert.equal(rotations, 0)
  } finally { await app.close() }
})
