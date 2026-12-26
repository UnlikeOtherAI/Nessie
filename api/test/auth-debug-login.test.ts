import './site-agent-session-handoff.cases.js'
import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { FastifyReply } from 'fastify'
import { requireSuperAdmin } from '../src/lib/super-admin.js'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { prepareUoaRefresh } from '../src/services/refresh-token-uoa.js'
import { resolveUoaLocalSessionContext } from '../src/services/uoa-session-context.js'
import { loadSessionUserById } from '../src/services/users.js'
import { buildMeResponse } from '../src/services/auth.js'
import { registerAuthDebugLoginRoutes } from '../src/routes/auth-debug-login.js'
import type { RouteDeps } from '../src/routes/types.js'
import { readSiteAgentSessionHandoff } from '../src/services/site-agent-session-handoff.js'

const token = 'a'.repeat(43)
const config = { mode: 'local', api: { rateLimit: { loginIp: { max: 100, windowMs: 60_000 } } } }
const rateLimiter = { guard: async () => ({ allowed: true }) }
const build = () => {
  const app = Fastify()
  let redeemCalls = 0
  const deps = {
    config, rateLimiter, allowedCorsOrigins: new Set(['https://app.nessie.test']), teamHostBaseDomain: null,
    authenticateRequest: async () => ({ claims: { providerType: 'local', sub: 'human' } }),
    prisma: { refreshToken: { findUnique: async () => null }, debugLoginRoute: { findUnique: async () => null } },
  } as unknown as RouteDeps
  registerAuthDebugLoginRoutes(app, deps, async () => { throw new Error('must not issue cookie') }, {
    prepare: prepareUoaRefresh, resolveContext: resolveUoaLocalSessionContext,
    loadUser: loadSessionUserById, buildMe: buildMeResponse,
    issue: async () => { throw new Error('must not issue code') },
    redeem: async () => { redeemCalls += 1; throw new Error('consumed or expired') },
  })
  return { app, calls: () => redeemCalls }
}
test('foreign origin cannot redeem and no-store is set for accepted requests', async () => {
  const { app, calls } = build()
  try {
    const denied = await app.inject({ method: 'POST', url: '/api/auth/debug-login/redeem',
      headers: { origin: 'https://foreign.test' }, payload: { token } })
    assert.equal(denied.statusCode, 403)
    assert.equal(calls(), 0)
    const expired = await app.inject({ method: 'POST', url: '/api/auth/debug-login/redeem', payload: { token } })
    assert.equal(expired.statusCode, 401)
    assert.equal(expired.headers['cache-control'], 'no-store')
    assert.equal(calls(), 1)
    assert.equal(expired.headers['set-cookie'], undefined)
  } finally { await app.close() }
})
test('refuses legacy dumps and local/machine issuance before upstream', async () => {
  const { app, calls } = build()
  try {
    const legacy = await app.inject({ method: 'POST', url: '/api/auth/debug-login/redeem',
      payload: { tokens: { accessToken: token } } })
    assert.equal(legacy.statusCode, 400)
    assert.equal(calls(), 0)
    const local = await app.inject({ method: 'POST', url: '/api/auth/debug-login/issue', payload: {} })
    assert.equal(local.statusCode, 403)
    assert.equal(local.headers['set-cookie'], undefined)
  } finally { await app.close() }
})

test('redeem creates a fresh session using current UOA roles and a matching independent cookie', async () => {
  const app = Fastify()
  const userId = '88888888-8888-4888-8888-888888888888'
  const organizationId = '55555555-5555-4555-8555-555555555555'
  const projectId = '66666666-6666-4666-8666-666666666666'
  const teamId = '99999999-9999-4999-8999-999999999999'
  const uoaIdentity = { subject: 'uoa-person', organizationId: 'uoa-org', teamId: 'uoa-team', tokenVersion: 2,
    assuranceCredentialId: undefined }
  const scopedConfig = 'https://api.nessie.test/api/auth/uoa/config?organizationId=uoa-org'
  const exchange = { accessToken: 'fresh-upstream-access', refreshToken: 'fresh-upstream-refresh',
    configUrl: scopedConfig, refreshTokenExpiresInSeconds: 3600,
    identity: { externalSubject: 'uoa-person', email: 'person@example.test', uoaTokenVersion: 2,
      team: { activeOrgId: 'uoa-org', activeTeamId: 'uoa-team', orgRole: 'member',
        teamIds: ['uoa-team'], teamRoles: { 'uoa-team': 'member' } } } }
  let built: unknown
  let issued: unknown
  const me = { user: { id: userId, displayName: 'Person', email: 'person@example.test', roleIds: ['member'] },
    session: { sessionId: 'fresh-session', issuedAt: new Date().toISOString() },
    context: { organizationId, projectId, teamId, bootstrapMode: false },
    auth: { providerId: 'uoa', providerType: 'uoa', autoRedirectToSso: false } }
  const deps = { config, rateLimiter, allowedCorsOrigins: new Set(['https://app.nessie.test']),
    prisma: { debugLoginRoute: { findUnique: async () => ({
      configUrl: scopedConfig, expiresAt: new Date(Date.now() + 60_000),
    }) },
      productAccountLink: { findFirst: async (input: unknown) => {
        assert.ok(JSON.stringify(input).includes('uoa-person'))
        return { userId }
      } } }, buildSessionForUser: async (input: unknown) => {
      built = input
      return { token: 'fresh-local-access', sessionId: 'fresh-session', claims: { org: organizationId } }
    } } as unknown as RouteDeps
  registerAuthDebugLoginRoutes(app, deps, async (_request, reply, input) => {
    issued = input
    reply.header('set-cookie', 'nessie_refresh_0123456789abcdef=independent-cookie; HttpOnly')
  }, { issue: async () => { throw new Error('not issue') },
    redeem: async (raw, configUrl) => {
      assert.equal(raw, token)
      assert.equal(configUrl, scopedConfig)
      return exchange
    },
    prepare: prepareUoaRefresh,
    resolveContext: async (_prisma, input) => {
      assert.deepEqual(input, { identity: uoaIdentity, userId })
      return { organizationId, projectId, teamId, role: 'admin' }
    }, loadUser: async () => ({ id: userId }) as Awaited<ReturnType<typeof loadSessionUserById>>,
    buildMe: async () => me as Awaited<ReturnType<typeof buildMeResponse>>,
  })
  try {
    const response = await app.inject({ method: 'POST', url: '/api/auth/debug-login/redeem',
      headers: { 'x-nessie-account-slot': '0123456789abcdef' }, payload: { token } })
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(built, { userId, organizationId, projectId, teamId,
      roles: ['member'], providerId: 'uoa', providerType: 'uoa', uoaIdentity })
    assert.deepEqual(issued, { userId, organizationId, sessionId: 'fresh-session',
      providerId: 'uoa', providerType: 'uoa', uoaSession: { exchange, identity: uoaIdentity } })
    assert.equal(response.json().data.token, 'fresh-local-access')
    assert.match(String(response.headers['set-cookie']), /independent-cookie/)
  } finally { await app.close() }
})

test('admin issue requires the live platform flag and exact source binding; personal handoff remains available', async () => {
  const app = Fastify()
  await app.register(cookie)
  const identity = { subject: 'uoa-person', organizationId: 'uoa-org', teamId: 'uoa-team', tokenVersion: 2 }
  let revokedAt: Date | null = null
  let expiresAt = new Date(Date.now() + 60000)
  let sessionId = 'source-session'
  let expectedIdentity = identity
  let superAdmin = true
  const platformPrisma = { user: { findUnique: async () => ({ superAdmin }) } } as unknown as PrismaClient
  const relays: unknown[] = []
  const scopedConfig = 'https://api.nessie.test/api/auth/uoa/config?organizationId=uoa-org&theme=nessie'
  const routes = new Map<string, { configUrl: string; expiresAt: Date }>()
  const redemptions: unknown[] = []
  const siteAgent = { installationId: '78000000-0000-4000-8000-000000000011', hostOrigin: 'https://app.nessie.test' }
  const deps = { config, rateLimiter, authSecret: 'fixture-secret',
    requireActorContext: () => ({
      actor: { actorId: 'person', actorType: 'user', roles: ['member'] },
    } as AuthorizedActionContext),
    requireSuperAdmin: (actor: AuthorizedActionContext, reply: FastifyReply) =>
      requireSuperAdmin(platformPrisma, actor, reply),
    allowedCorsOrigins: new Set(['https://app.nessie.test']),
    authenticateRequest: async () => ({ claims: { providerType: 'uoa', sub: 'person',
      sid: 'source-session', uoaIdentity: identity } }),
    prisma: { debugLoginRoute: {
      create: async ({ data }: { data: { codeDigest: string; configUrl: string; expiresAt: Date } }) => {
        assert.deepEqual(Object.keys(data).sort(), ['codeDigest', 'configUrl', 'expiresAt'])
        assert.match(data.codeDigest, /^[a-f0-9]{64}$/)
        assert.equal(routes.has(data.codeDigest), false)
        routes.set(data.codeDigest, data)
      },
      findUnique: async ({ where }: { where: { codeDigest: string } }) => routes.get(where.codeDigest) ?? null,
    }, siteAgentInstallation: { findFirst: async () => ({ id: 'installation',
      publicId: siteAgent.installationId, frontendOrigin: siteAgent.hostOrigin }) },
    refreshToken: { findUnique: async () => ({ userId: 'person', sessionId, revokedAt,
      expiresAt, familyId: 'source-family', providerId: 'uoa', providerType: 'uoa', id: 'source-token' }) } },
  } as unknown as RouteDeps
  registerAuthDebugLoginRoutes(app, deps, async () => { throw new Error('must not mint source cookie') }, {
    issue: async input => { relays.push(input); return { token, expiresIn: 1800 } },
    redeem: async (raw, configUrl) => {
      redemptions.push([raw, configUrl])
      throw new Error('Revocation remains authoritative at UOA')
    },
    prepare: async () => ({ credential: { configUrl: scopedConfig },
      refreshToken: 'source-upstream-refresh', expectedIdentity }) as Awaited<ReturnType<typeof prepareUoaRefresh>>,
    resolveContext: resolveUoaLocalSessionContext, loadUser: loadSessionUserById, buildMe: buildMeResponse,
  })
  const issue = () => app.inject({ method: 'POST', url: '/api/auth/debug-login/admin-issue',
    headers: { cookie: 'nessie_refresh=source-local-refresh', origin: 'https://app.nessie.test' },
    payload: { previousToken: token } })
  try {
    const success = await issue()
    assert.equal(success.statusCode, 200, success.body)
    assert.equal(success.json().data.expiresIn, 1800)
    assert.equal(success.json().data.token, token)
    assert.equal(success.headers['set-cookie'], undefined)
    assert.deepEqual(relays, [{ configUrl: scopedConfig,
      refreshToken: 'source-upstream-refresh', previousToken: token }])
    const redeem = () => app.inject({ method: 'POST', url: '/api/auth/debug-login/redeem', payload: { token } })
    assert.equal((await redeem()).statusCode, 401)
    assert.deepEqual(redemptions, [[token, scopedConfig]])
    for (const route of routes.values()) route.expiresAt = new Date(0)
    assert.equal((await redeem()).statusCode, 401)
    assert.equal(redemptions.length, 1)
    superAdmin = false
    assert.equal((await issue()).statusCode, 403)
    const bareIssue = await app.inject({ method: 'POST', url: '/api/auth/debug-login/issue',
      headers: { cookie: 'nessie_refresh=source-local-refresh', origin: siteAgent.hostOrigin },
      payload: {} })
    assert.equal(bareIssue.statusCode, 403)
    assert.equal(bareIssue.json().error.code, 'SITE_AGENT_CONTEXT_INVALID')
    const frame = await app.inject({ method: 'POST', url: '/api/auth/debug-login/issue',
      headers: { cookie: 'nessie_refresh=source-local-refresh', origin: siteAgent.hostOrigin },
      payload: { siteAgent } })
    assert.equal(frame.statusCode, 200, frame.body)
    const handoff = readSiteAgentSessionHandoff(frame.json().data.token, siteAgent, 'fixture-secret')
    assert.equal(handoff?.configUrl, scopedConfig)
    assert.equal(handoff?.code, token)
    superAdmin = true
    const adminWithSiteAgent = await app.inject({ method: 'POST', url: '/api/auth/debug-login/admin-issue',
      headers: { cookie: 'nessie_refresh=source-local-refresh', origin: 'https://app.nessie.test' },
      payload: { siteAgent } })
    assert.equal(adminWithSiteAgent.statusCode, 400)
    revokedAt = new Date()
    assert.equal((await issue()).statusCode, 403)
    revokedAt = null
    expiresAt = new Date(Date.now() - 1000)
    assert.equal((await issue()).statusCode, 403)
    expiresAt = new Date(Date.now() + 60000)
    sessionId = 'another-session'
    assert.equal((await issue()).statusCode, 403)
    sessionId = 'source-session'
    expectedIdentity = { ...identity, teamId: 'other-team' }
    assert.equal((await issue()).statusCode, 403)
    assert.equal(relays.length, 2)
  } finally { await app.close() }
})
