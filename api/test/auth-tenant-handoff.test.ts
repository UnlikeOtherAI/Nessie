import assert from 'node:assert/strict'
import test from 'node:test'
import cookie from '@fastify/cookie'
import Fastify from 'fastify'

import { registerBillingAccessHook } from '../src/lib/billing-access-hook.js'
import { issueSessionToken } from '../src/auth/session.js'
import { registerAuthTenantHandoffRoute } from '../src/routes/auth-tenant-handoff.js'
import { deriveRefreshTokenSuccessor, hashRefreshToken } from '../src/services/refresh-token-crypto.js'
import { REFRESH_TOKEN_REPLAY_GRACE_MS, type RefreshTokenRecord } from '../src/services/refresh-token-family.js'
import { directoryDepsFor } from './support/tenant-host-live-fixture.js'
import { verifyTenantSessionHandoff } from '../src/services/tenant-session-handoff.js'
import { withTeamInterfaces } from './support/team-interface-fakes.js'

process.env.UOA_DOMAIN ??= 'api.example.test'
process.env.UOA_CONFIG_URL ??= 'https://api.example.test/api/auth/sso/config'
process.env.UOA_JWKS_URL ??= 'https://api.example.test/.well-known/jwks.json'
process.env.UOA_REDIRECT_URL ??= 'https://app.example.test/login'
process.env.UOA_CONFIG_JWT_KID ??= 'test-kid'
process.env.UOA_CONFIG_JWT_PRIVATE_KEY_B64 ??= Buffer.from('not-a-real-key').toString('base64')
process.env.UOA_CLIENT_SECRET ??= 'test-client-secret'

const SECRET = 'handoff-mint-test-secret'
const SLOT = '0123456789abcdef'
const USER = '11111111-1111-4111-8111-111111111111'
const SID = '22222222-2222-4222-8222-222222222222'
const FAMILY = '33333333-3333-4333-8333-333333333333'
const IDENTITY = { subject: 'subject', organizationId: 'uoa-org-acme', teamId: 'uoa-team-design', tokenVersion: 7 }
const TOKEN = (await issueSessionToken({
  sub: USER, org: 'local-org', proj: 'local-project', team: 'local-team', roles: ['member'], tv: 4,
  providerId: 'uoa', providerType: 'uoa', uoaIdentity: IDENTITY,
}, SECRET, 600, SID)).token

const SUCCESSOR = deriveRefreshTokenSuccessor('cookie-a', SECRET)
type FixtureOptions = {
  human?: boolean; missingCookie?: boolean; otherSession?: boolean; revokedSession?: boolean; expiredCookie?: boolean
  rotation?: 'recent' | 'outside-grace' | 'tampered' | 'other-family' | 'other-session' | 'expired-successor'
}
const appFor = async (input: FixtureOptions = {}) => {
  const app = Fastify({ logger: false })
  await app.register(cookie)
  const actor = {
    actor: { actorType: input.human === false ? 'agent' : 'user', actorId: USER },
    tenant: { organizationId: 'local-org' },
    actionContext: { uoaIdentity: IDENTITY },
  }
  app.addHook('preHandler', async request => { request.actorContext = actor as never })
  registerBillingAccessHook(app, {} as never, {
    readAccess: async () => ({ access: { allowed: false } } as never),
  })
  const now = Date.now()
  const record: RefreshTokenRecord = {
    id: 'predecessor', tokenHash: hashRefreshToken('cookie-a'), replacedById: null, replayProtectedUntil: null,
    familyId: FAMILY, sessionId: input.otherSession ? '44444444-4444-4444-8444-444444444444' : SID,
    userId: USER, revokedAt: null, expiresAt: new Date(now + (input.expiredCookie ? -1 : 600_000)),
    providerId: 'uoa', providerType: 'uoa',
  }
  const records = [record]
  if (input.rotation) {
    const successor: RefreshTokenRecord = { ...record, id: 'successor', tokenHash: hashRefreshToken(SUCCESSOR) }
    record.revokedAt = new Date(now - (input.rotation === 'outside-grace' ? REFRESH_TOKEN_REPLAY_GRACE_MS + 1000 : 1000))
    record.replacedById = successor.id
    if (input.rotation === 'tampered') successor.tokenHash = hashRefreshToken('unrelated-cookie')
    if (input.rotation === 'other-family') successor.familyId = '44444444-4444-4444-8444-444444444444'
    if (input.rotation === 'other-session') successor.sessionId = '44444444-4444-4444-8444-444444444444'
    if (input.rotation === 'expired-successor') successor.expiresAt = new Date(now - 1)
    records.push(successor)
  }
  registerAuthTenantHandoffRoute(app, {
    authSecret: SECRET, config: { mode: 'selfHosted' }, teamHostBaseDomain: 'nessie.works',
    allowedCorsOrigins: new Set(['https://app.nessie.works']),
    requireActorContext: () => actor,
    requireUserActor: (_actor: unknown, reply: { code: (status: number) => { send: () => void } }) => {
      if (input.human !== false) return true
      reply.code(403).send()
      return false
    },
    getAuthorizationToken: () => TOKEN,
    prisma: {
      ...withTeamInterfaces({}),
      // No mutation methods: any rotation, replay extension or revocation is a test failure.
      refreshToken: { findUnique: async ({ where }: { where: { tokenHash?: string; id?: string } }) =>
        input.missingCookie ? null
          : records.find(row => row.tokenHash === where.tokenHash || row.id === where.id) ?? null },
      authSession: { findUnique: async () => input.revokedSession ? { revokedAt: new Date() } : null },
    },
  } as never, {
    fetchImpl: (async (url: URL) => {
      const resolved = url.searchParams.get('team') === 'design' ? 'uoa-team-design' : 'uoa-team-private'
      const body = url.pathname === '/domain/orgs/resolve'
        ? { ok: true, org_id: 'uoa-org-acme' }
        : { ok: true, team_id: resolved, org_id: 'uoa-org-acme' }
      return new Response(JSON.stringify(body), { status: 200 })
    }) as never,
    resolveHost: (async () => ['93.184.216.34']) as never,
  }, directoryDepsFor('uoa-org-acme', [{ organizationId: 'uoa-org-acme',
    teamId: 'uoa-team-design', label: 'Design' }]))
  return app
}

test('a billing-held human with the exact named-cookie sign-in gets a target-bound proof', async () => {
  const app = await appFor()
  try {
    const targetOrigin = 'https://design.acme.nessie.works'
    const result = await app.inject({ method: 'POST', url: '/api/auth/tenant-handoff',
      headers: { 'x-nessie-account-slot': SLOT, cookie: `nessie_refresh_${SLOT}=cookie-a` },
      payload: { targetOrigin } })
    assert.equal(result.statusCode, 200)
    const held = verifyTenantSessionHandoff(result.json().data.proof, SECRET, targetOrigin)
    assert.equal(held?.accountSlot, SLOT)
    assert.equal(held?.familyId, FAMILY)
    assert.equal(held?.sessionId, SID)
    assert.equal(result.headers['cache-control'], 'no-store')
    assert.equal(result.headers['set-cookie'], undefined, 'issuance does not rotate or mint a refresh family')
  } finally { await app.close() }
})

test('handoff issuance accepts a verified recent predecessor and its current descendant without cookie writes', async () => {
  const app = await appFor({ rotation: 'recent' })
  const targetOrigin = 'https://design.acme.nessie.works'
  try {
    for (const raw of ['cookie-a', SUCCESSOR]) {
      const result = await app.inject({ method: 'POST', url: '/api/auth/tenant-handoff',
        headers: { 'x-nessie-account-slot': SLOT, cookie: `nessie_refresh_${SLOT}=${raw}` },
        payload: { targetOrigin } })
      assert.equal(result.statusCode, 200, result.body)
      const held = verifyTenantSessionHandoff(result.json().data.proof, SECRET, targetOrigin)
      assert.equal(held?.accountSlot, SLOT)
      assert.equal(held?.familyId, FAMILY)
      assert.equal(held?.sessionId, SID)
      assert.equal(held?.userId, USER)
      assert.equal(result.headers['set-cookie'], undefined)
    }
  } finally { await app.close() }
})

test('invalid predecessor chains, expired cookies and revoked or different sessions receive no handoff', async () => {
  const scenarios: FixtureOptions[] = [
    { rotation: 'outside-grace' }, { rotation: 'tampered' }, { rotation: 'other-family' },
    { rotation: 'other-session' }, { rotation: 'expired-successor' }, { expiredCookie: true },
    { rotation: 'recent', otherSession: true }, { rotation: 'recent', revokedSession: true },
  ]
  for (const scenario of scenarios) {
    const app = await appFor(scenario)
    try {
      const result = await app.inject({ method: 'POST', url: '/api/auth/tenant-handoff',
        headers: { 'x-nessie-account-slot': SLOT, cookie: `nessie_refresh_${SLOT}=cookie-a` },
        payload: { targetOrigin: 'https://app.nessie.works' } })
      assert.equal(result.statusCode, 401, `${JSON.stringify(scenario)}: ${result.body}`)
      assert.equal(result.json().error.code, 'HANDOFF_SESSION_INVALID')
      assert.equal(result.json().data?.proof, undefined)
      assert.equal(result.headers['set-cookie'], undefined)
      if (scenario.rotation === 'outside-grace') {
        const current = await app.inject({ method: 'POST', url: '/api/auth/tenant-handoff',
          headers: { 'x-nessie-account-slot': SLOT, cookie: `nessie_refresh_${SLOT}=${SUCCESSOR}` },
          payload: { targetOrigin: 'https://app.nessie.works' } })
        assert.equal(current.statusCode, 200, 'rejected issuance leaves the healthy descendant usable')
      }
    } finally { await app.close() }
  }
})

test('CORS trust alone cannot hand an outsider into a sibling team', async () => {
  const app = await appFor()
  try {
    const result = await app.inject({ method: 'POST', url: '/api/auth/tenant-handoff',
      headers: { 'x-nessie-account-slot': SLOT, cookie: `nessie_refresh_${SLOT}=cookie-a` },
      payload: { targetOrigin: 'https://private.acme.nessie.works' } })
    assert.equal(result.statusCode, 403)
    assert.equal(result.json().error.code, 'HANDOFF_TARGET_UNAVAILABLE')
  } finally { await app.close() }
})

test('another refresh session, missing selected cookie, non-human or foreign origin gets no proof', async () => {
  for (const scenario of [{ otherSession: true }, { missingCookie: true }, { human: false }, {}]) {
    const app = await appFor(scenario)
    try {
      const response = await app.inject({ method: 'POST', url: '/api/auth/tenant-handoff',
        headers: { 'x-nessie-account-slot': SLOT, cookie: `nessie_refresh_${SLOT}=cookie-a` },
        payload: { targetOrigin: Object.keys(scenario).length ? 'https://app.nessie.works' : 'https://attacker.test' } })
      assert.ok(response.statusCode >= 400)
      assert.equal(response.body ? response.json().data?.proof : undefined, undefined)
    } finally { await app.close() }
  }
})
