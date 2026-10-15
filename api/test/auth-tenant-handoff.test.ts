import { uoaDirectoryCacheFixture } from './fixtures/uoa-directory-cache.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import cookie from '@fastify/cookie'
import Fastify from 'fastify'

import { issueSessionToken } from '../src/auth/session.js'
import { registerAuthTenantHandoffRoute } from '../src/routes/auth-tenant-handoff.js'
import { hashRefreshToken } from '../src/services/refresh-token-crypto.js'
import { clearUoaTeamDirectoryCache } from '../src/services/uoa-directory-cache.js'
import { verifyTenantSessionHandoff } from '../src/services/tenant-session-handoff.js'

process.env.UOA_DOMAIN ??= 'api.example.test'
process.env.UOA_CONFIG_URL ??= 'https://api.example.test/api/auth/sso/config'
process.env.UOA_JWKS_URL ??= 'https://api.example.test/.well-known/jwks.json'
process.env.UOA_REDIRECT_URL ??= 'https://app.example.test/login'
process.env.UOA_CONFIG_JWT_KID ??= 'test-kid'
process.env.UOA_CONFIG_JWT_PRIVATE_KEY_B64 ??= Buffer.from('not-a-real-key').toString('base64')
process.env.UOA_CLIENT_SECRET ??= 'test-client-secret'

const { remember: rememberUoaTeamDirectory } = uoaDirectoryCacheFixture(
  () => IDENTITY,
)

const SECRET = 'handoff-mint-test-secret'
const SLOT = '0123456789abcdef'
const USER = '11111111-1111-4111-8111-111111111111'
const SID = '22222222-2222-4222-8222-222222222222'
const FAMILY = '33333333-3333-4333-8333-333333333333'
const IDENTITY = { subject: 'subject', organizationId: 'uoa-org-acme', teamId: 'uoa-team-design', tokenVersion: 7 }
const TOKEN = issueSessionToken({
  sub: USER, org: 'local-org', proj: 'local-project', team: 'local-team', roles: ['member'], tv: 4,
  providerId: 'uoa', providerType: 'uoa', uoaIdentity: IDENTITY,
}, SECRET, 600, SID).token

const appFor = async (input: { human?: boolean; missingCookie?: boolean; otherSession?: boolean } = {}) => {
  clearUoaTeamDirectoryCache()
  rememberUoaTeamDirectory(USER, {
    entries: [{ organizationId: 'uoa-org-acme', teamId: 'uoa-team-design', label: 'Design' }], pendingInvites: [],
  } as never)
  const app = Fastify({ logger: false })
  await app.register(cookie)
  const record = {
    familyId: FAMILY, sessionId: input.otherSession ? '44444444-4444-4444-8444-444444444444' : SID,
    userId: USER, revokedAt: null, expiresAt: new Date(Date.now() + 600_000),
    providerId: 'uoa', providerType: 'uoa',
  }
  registerAuthTenantHandoffRoute(app, {
    authSecret: SECRET, config: { mode: 'selfHosted' }, teamHostBaseDomain: 'nessie.works',
    allowedCorsOrigins: new Set(['https://app.nessie.works']),
    requireActorContext: () => ({ actor: { actorType: input.human === false ? 'agent' : 'user', actorId: USER },
      tenant: { organizationId: 'local-org' }, actionContext: { uoaIdentity: IDENTITY } }),
    requireUserActor: (_actor: unknown, reply: { code: (status: number) => { send: () => void } }) => {
      if (input.human !== false) return true
      reply.code(403).send()
      return false
    },
    getAuthorizationToken: () => TOKEN,
    prisma: {
      refreshToken: { findUnique: async ({ where }: { where: { tokenHash: string } }) =>
        !input.missingCookie && where.tokenHash === hashRefreshToken('cookie-a') ? record : null },
      authSession: { findUnique: async () => null },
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
  }, { settings: null })
  return app
}

test('a human with the exact named-cookie sign-in gets a target-bound proof', async () => {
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
  } finally { await app.close(); clearUoaTeamDirectoryCache() }
})

test('CORS trust alone cannot hand an outsider into a sibling team', async () => {
  const app = await appFor()
  try {
    const result = await app.inject({ method: 'POST', url: '/api/auth/tenant-handoff',
      headers: { 'x-nessie-account-slot': SLOT, cookie: `nessie_refresh_${SLOT}=cookie-a` },
      payload: { targetOrigin: 'https://private.acme.nessie.works' } })
    assert.equal(result.statusCode, 403)
    assert.equal(result.json().error.code, 'HANDOFF_TARGET_UNAVAILABLE')
  } finally { await app.close(); clearUoaTeamDirectoryCache() }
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
    } finally { await app.close(); clearUoaTeamDirectoryCache() }
  }
})
