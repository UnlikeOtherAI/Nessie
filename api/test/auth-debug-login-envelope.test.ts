import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test, { beforeEach } from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { encryptWithKeyRing, toEncryptionKeyRing } from '@nessie/runtime'
import { mockPinnedFetch } from '../../packages/runtime/test/mock-pinned-fetch.js'
import { registerAuthDebugLoginRoutes } from '../src/routes/auth-debug-login.js'
import type { RouteDeps } from '../src/routes/types.js'
import { openDebugLoginCode, sealDebugLoginCode } from '../src/services/debug-login-code.js'
import { issueUoaDebugLogin, redeemUoaDebugLogin } from '../src/services/uoa-debug-login.js'
import type { prepareUoaRefresh } from '../src/services/refresh-token-uoa.js'
import type { loadSessionUserById } from '../src/services/users.js'
import type { buildMeResponse } from '../src/services/auth.js'
import { completeSessionClaims, jwtForClaims, uoaEnv, withUoaEnv } from './uoa-auth.fixture.js'

beforeEach(mockPinnedFetch)
const secret = 'isolated-debug-envelope-secret'
const origin = 'https://app.nessie.test'
const userId = '88888888-8888-4888-8888-888888888888'
const organizationId = '55555555-5555-4555-8555-555555555555'
const projectId = '66666666-6666-4666-8666-666666666666'
const teamId = '99999999-9999-4999-8999-999999999999'

test('ordinary issue, paste redemption and renewal retain the source configuration and UOA grant authority', async t => {
  await withUoaEnv(async () => {
    const app = Fastify()
    await app.register(cookie)
    t.after(() => app.close())
    let configUrl = uoaEnv.UOA_CONFIG_URL
    let sourceRevoked = false
    let transportCalls = 0
    const grants = new Map<string, { config: string; consumed: boolean; expired: boolean }>()
    t.mock.method(globalThis, 'fetch', async (input: URL, init: RequestInit) => {
      transportCalls++
      const url = new URL(String(input))
      const body = JSON.parse(String(init.body))
      const config = url.searchParams.get('config_url')!
      const denied = () => new Response('{}', { status: 401 })
      if (sourceRevoked) return denied()
      if (url.pathname === '/auth/debug-login/issue') {
        assert.equal(config, configUrl)
        assert.equal(body.refresh_token, 'source-refresh')
        if (body.previous_token) {
          const previous = grants.get(body.previous_token)
          assert.ok(previous, 'Renew must unwrap the UOA grant, never send the encrypted envelope')
          assert.equal(previous.config, config)
          previous.consumed = true
        }
        const token = randomBytes(32).toString('base64url')
        grants.set(token, { config, consumed: false, expired: false })
        return new Response(JSON.stringify({ token, expires_in: 237 }))
      }
      assert.equal(url.pathname, '/auth/debug-login/redeem')
      const grant = grants.get(body.token)
      if (!grant || grant.config !== config || grant.consumed || grant.expired) return denied()
      grant.consumed = true
      return new Response(JSON.stringify({ access_token: jwtForClaims(completeSessionClaims),
        refresh_token: `recipient-${body.token}`, token_type: 'Bearer', expires_in: 600,
        refresh_token_expires_in: 1800 }))
    })
    const identity = { subject: completeSessionClaims.sub, organizationId: 'org-active',
      teamId: 'team-active', tokenVersion: 7 }
    const me = { user: { id: userId, displayName: 'Fixture person', email: 'fixture@example.test', roleIds: ['member'] },
      session: { sessionId: 'recipient', issuedAt: new Date().toISOString() },
      context: { organizationId, projectId, teamId, bootstrapMode: false },
      auth: { providerId: 'uoa', providerType: 'uoa', autoRedirectToSso: false } }
    const deps = { authSecret: secret, allowedCorsOrigins: new Set([origin]),
      config: { mode: 'local', api: { rateLimit: { loginIp: { max: 100, windowMs: 60_000 } } } },
      rateLimiter: { guard: async () => ({ allowed: true }) },
      requireActorContext: () => ({ actor: { actorId: userId, actorType: 'user' } }),
      requireSuperAdmin: async () => true,
      authenticateRequest: async () => ({ claims: { sub: userId, sid: 'source', providerType: 'uoa', uoaIdentity: identity } }),
      prisma: { refreshToken: { findUnique: async () => ({ userId, sessionId: 'source', revokedAt: null,
        expiresAt: new Date(Date.now() + 600_000) }) }, productAccountLink: { findFirst: async () => ({ userId }) } },
      buildSessionForUser: async () => ({ token: 'recipient-access', sessionId: 'recipient', claims: {} }),
    } as unknown as RouteDeps
    let cookies = 0
    registerAuthDebugLoginRoutes(app, deps, async (_request, reply, input) => {
      assert.equal(input.uoaSession?.exchange.configUrl, configUrl)
      assert.ok(input.uoaSession?.exchange.refreshToken.startsWith('recipient-'))
      cookies++
      reply.header('set-cookie', 'nessie_refresh_0123456789abcdef=recipient; HttpOnly')
    }, { issue: issueUoaDebugLogin, redeem: redeemUoaDebugLogin,
      prepare: async () => ({ credential: { configUrl }, expectedIdentity: identity,
        refreshToken: 'source-refresh' }) as Awaited<ReturnType<typeof prepareUoaRefresh>>,
      resolveContext: async () => ({ organizationId, projectId, teamId, role: 'member' }),
      loadUser: async () => ({ id: userId }) as Awaited<ReturnType<typeof loadSessionUserById>>,
      buildMe: async () => me as Awaited<ReturnType<typeof buildMeResponse>>,
    })
    const issue = async (previousToken?: string) => app.inject({ method: 'POST', url: '/api/auth/debug-login/admin-issue',
      headers: { cookie: 'nessie_refresh=source-cookie', origin }, payload: { previousToken } })
    const redeem = (token: string) => app.inject({ method: 'POST', url: '/api/auth/debug-login/redeem',
      headers: { origin, 'x-nessie-account-slot': '0123456789abcdef' }, payload: { token } })
    for (const config of [uoaEnv.UOA_CONFIG_URL, `${uoaEnv.UOA_CONFIG_URL}?organizationId=org-active&theme=nessie`]) {
      configUrl = config
      const issued = await issue()
      assert.equal(issued.statusCode, 200, issued.body)
      assert.equal(issued.json().data.url, origin)
      assert.equal(issued.json().data.expiresIn, 237)
      const token = issued.json().data.token as string
      assert.equal(openDebugLoginCode(token, secret)?.configUrl, config)
      const imported = await redeem(token)
      assert.equal(imported.statusCode, 200, imported.body)
      assert.match(String(imported.headers['set-cookie']), /recipient/)
      assert.equal((await redeem(token)).statusCode, 401, 'UOA still consumes every code once')

      const previous = (await issue()).json().data.token as string
      const renewed = await issue(previous)
      assert.equal(renewed.statusCode, 200, renewed.body)
      assert.equal((await redeem(previous)).statusCode, 401)
      assert.equal((await redeem(renewed.json().data.token)).statusCode, 200)
    }
    const token = (await issue()).json().data.token as string
    const calls = transportCalls
    const tampered = `${token.slice(0, -8)}AAAAAAAA`
    assert.equal((await redeem(tampered)).statusCode, 401)
    assert.equal((await issue(tampered)).statusCode, 403)
    const foreign = sealDebugLoginCode({ code: openDebugLoginCode(token, secret)!.code,
      configUrl: 'https://foreign.test/config' }, secret)
    assert.equal((await redeem(foreign)).statusCode, 401)
    assert.equal((await issue(foreign)).statusCode, 403)
    assert.equal(transportCalls, calls, 'Invalid envelopes and configurations never reach UOA')
    const cookieCount = cookies
    sourceRevoked = true
    assert.equal((await redeem(token)).statusCode, 401)
    assert.equal(cookies, cookieCount, 'A revoked source cannot create recipient cookies')
    sourceRevoked = false
    grants.get(openDebugLoginCode(token, secret)!.code)!.expired = true
    assert.equal((await redeem(token)).statusCode, 401)
    assert.equal(cookies, cookieCount)
  })
})

test('ordinary envelope rejects another signing secret and cannot impersonate a site handoff', () => {
  const token = sealDebugLoginCode({ code: 'a'.repeat(43), configUrl: uoaEnv.UOA_CONFIG_URL }, secret)
  assert.equal(openDebugLoginCode(token, 'different-secret'), null)
  assert.equal(openDebugLoginCode('nessie-site-session-v1.abc.def.ghi', secret), null)
  const prefix = 'nessie-login-v1.'
  const sealed = JSON.parse(Buffer.from(token.slice(prefix.length), 'base64url').toString())
  sealed.authTag = (sealed.authTag.startsWith('0') ? '1' : '0') + sealed.authTag.slice(1)
  assert.equal(openDebugLoginCode(prefix + Buffer.from(JSON.stringify(sealed)).toString('base64url'), secret), null)
  const otherPurpose = encryptWithKeyRing(toEncryptionKeyRing(secret), 'different-purpose', JSON.stringify({
    code: 'a'.repeat(43), configUrl: uoaEnv.UOA_CONFIG_URL,
  }))
  assert.equal(openDebugLoginCode(prefix + Buffer.from(JSON.stringify(otherPurpose)).toString('base64url'), secret), null)
})
