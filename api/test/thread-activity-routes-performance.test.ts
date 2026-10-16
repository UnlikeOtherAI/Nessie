import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { readUoaOrgMe, UoaOrgMeRequestScopeError, type PinnedFetch, type UoaOrgMeRequestScope } from '@nessie/runtime'
import { issueSessionToken } from '../src/auth/session.js'
import { createRequestAdmission, getAuthorizationToken } from '../src/services/request-admission.js'
import { createAuthSessionRevocationChecker, recordAuthSession } from '../src/services/auth-session-registry.js'
import { registerThreadActivityRoutes } from '../src/routes/thread-activity.js'
import { registerUnreadDirectMessageRoutes } from '../src/routes/unread-direct-messages.js'
import { seedThreadActivityPerformance } from './support/thread-activity-performance-fixture.js'
import { authorizeUoaRequest } from '../src/services/uoa-request-authorization.js'
import { registerGlobalAuthHook } from '../src/lib/global-auth-hook.js'
import { requestUoaReadOf } from '../src/services/request-uoa-read.js'
import { RateLimiter } from '../src/services/rate-limit.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const routeDeps = (prisma: PrismaClient) => ({
  prisma,
  requireActorContext: (request) => request.actorContext ?? null,
  requireUserActor: (context: AuthorizedActionContext): context is AuthorizedActionContext & {
    actor: AuthorizedActionContext['actor'] & { actorType: 'user' }
  } => context.actor.actorType === 'user',
} satisfies Parameters<typeof registerThreadActivityRoutes>[1])

databaseTest('real signed-session HTTP admission bounds inbox reads to the selected team', async (t) => {
  const prisma = new PrismaClient()
  const fixture = await seedThreadActivityPerformance(prisma, { roots: 8, replies: 24 })
  const app = Fastify()
  t.after(async () => { await app.close(); await fixture.cleanup(); await prisma.$disconnect() })
  const secret = randomUUID()
  const claims = {
    sub: fixture.input.userId, org: fixture.input.organizationId,
    proj: fixture.channels[0]!.projectId!, team: fixture.input.teamId,
    roles: ['member'], providerId: 'local', providerType: 'local-bootstrap' as const, tv: 0,
  }
  const session = issueSessionToken(claims, secret, 60)
  await recordAuthSession(prisma, { sessionId: session.sessionId, userId: fixture.input.userId })
  await prisma.refreshToken.create({ data: {
    userId: fixture.input.userId, sessionId: session.sessionId, familyId: randomUUID(),
    tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 60_000),
    providerId: 'local', providerType: 'local-bootstrap',
  } })
  const admission = createRequestAdmission({
    authSecret: secret, config: loadConfig(), getAuthorizationToken, prisma,
    isSessionRevokedById: createAuthSessionRevocationChecker(prisma),
  })
  app.addHook('preHandler', async (request, reply) => {
    if (!(await admission(request, reply))) return reply
    return undefined
  })
  // These route adapters only retrieve/check the context produced by the real
  // admission above. No fixture supplies or replaces an authenticated actor.
  const deps = routeDeps(prisma)
  registerThreadActivityRoutes(app, deps)
  registerUnreadDirectMessageRoutes(app, deps)
  const get = (url: string, token = session.token) => app.inject({ url,
    headers: { authorization: `Bearer ${token}` } })
  const response = await get('/api/threads/activity?limit=25')
  assert.equal(response.statusCode, 200, response.body)
  const body = response.json()
  assert.ok(body.data.items.length > 0)
  for (const row of body.data.items) {
    assert.ok(fixture.channels.slice(0, 2).some((channel) => channel.id === row.channelId))
    assert.ok(row.recentReplies.length <= 3)
    assert.ok(row.latestReply.content.length > 0)
    assert.equal(row.root.attachmentCount, 0)
  }
  for (const url of ['/api/threads/activity/summary', '/api/direct-messages/unread/summary']) {
    const summary = await get(url)
    assert.equal(summary.statusCode, 200, summary.body)
    assert.deepEqual(Object.keys(summary.json().data), ['unreadTotal'])
    assert.equal((await app.inject({ url })).statusCode, 401)
  }
  const switched = issueSessionToken({ ...claims, team: fixture.teams[1]!.id }, secret, 60, session.sessionId)
  const sibling = await get('/api/threads/activity?limit=25', switched.token)
  assert.equal(sibling.statusCode, 200, sibling.body)
  assert.equal(sibling.json().data.items.length, 2)
  assert.equal(sibling.json().data.items.every((row: { channelId: string }) =>
    fixture.channels.slice(2).some((channel) => channel.id === row.channelId)), true)
  const invalid = `${session.token.slice(0, -1)}${session.token.endsWith('x') ? 'y' : 'x'}`
  assert.equal((await get('/api/threads/activity/summary', invalid)).statusCode, 401)
  await prisma.user.update({ where: { id: fixture.input.userId }, data: { tokenVersion: 1 } })
  assert.equal((await get('/api/threads/activity/summary')).statusCode, 401)
})

databaseTest('real UOA admission and disclosure share a request proof and recheck the next request', async (t) => {
  const prisma = new PrismaClient()
  const fixture = await seedThreadActivityPerformance(prisma, { roots: 8, replies: 24 })
  const app = Fastify()
  t.after(async () => { await app.close(); await fixture.cleanup(); await prisma.$disconnect() })
  const identity = { organizationId: `perf03-org-${randomUUID()}`, subject: `perf03-${randomUUID()}`,
    teamId: `perf03-team-${randomUUID()}`, tokenVersion: 1 }
  const otherTeam = `perf03-team-${randomUUID()}`
  const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    type: 'pkcs8', format: 'pem',
  }).toString()
  const env = { UOA_BASE_URL: 'https://uoa.test', UOA_DOMAIN: 'nessie.test',
    UOA_CONFIG_URL: 'https://nessie.test/config', UOA_CONFIG_JWT_KID: 'perf03',
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKeyPem).toString('base64'),
    UOA_CLIENT_SECRET: 'synthetic-perf03', UOA_JWKS_URL: 'https://nessie.test/jwks',
    UOA_REDIRECT_URL: 'https://nessie.test/callback' }
  const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]))
  Object.assign(process.env, env)
  t.after(() => { for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  } })
  await prisma.organization.update({ where: { id: fixture.input.organizationId }, data: {
    externalOrgId: identity.organizationId,
  } })
  for (const [index, team] of fixture.teams.entries()) await prisma.team.update({ where: { id: team.id }, data: {
    externalOrgId: identity.organizationId, externalTeamId: index === 0 ? identity.teamId : otherTeam,
  } })
  await prisma.productAccountLink.create({ data: { organizationId: fixture.input.organizationId,
    userId: fixture.input.userId, productSlug: 'nessie', status: 'linked', uoaSub: identity.subject,
    uoaTokenVersion: identity.tokenVersion, activeOrgId: identity.organizationId, activeTeamId: identity.teamId,
  } })
  let calls = 0
  let revoked = false
  let selectedTeamHeld = true
  const transport = { resolveHost: async () => ['93.184.216.34'], fetchImpl: (async (url, init) => {
    calls += 1
    assert.equal(new URL(url).pathname, '/org/me')
    assert.ok(new Headers(init?.headers).get('x-uoa-subject-assertion'))
    return new Response(JSON.stringify(revoked ? { code: 'ACCESS_DENIED' } : {
      org: { org_id: identity.organizationId, org_role: 'member',
        teams: [otherTeam, ...(selectedTeamHeld ? [identity.teamId] : [])],
        team_directory: [],
      },
    }), { status: revoked ? 403 : 200 })
  }) as PinnedFetch }
  const secret = randomUUID()
  const config = loadConfig({ argv: [], env: { NESSIE_MODE: 'local' } })
  const claims = { sub: fixture.input.userId, org: fixture.input.organizationId,
    proj: fixture.channels[0]!.projectId!, team: fixture.input.teamId, roles: ['member'],
    providerId: 'uoa', providerType: 'uoa' as const, tv: 0, uoaIdentity: identity }
  const session = issueSessionToken(claims, secret, 60)
  await recordAuthSession(prisma, { sessionId: session.sessionId, userId: fixture.input.userId })
  await prisma.refreshToken.create({ data: { userId: fixture.input.userId, sessionId: session.sessionId,
    familyId: randomUUID(), tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 60_000),
    providerId: 'uoa', providerType: 'uoa',
  } })
  const admission = createRequestAdmission({ authSecret: secret, config, prisma, getAuthorizationToken,
    isSessionRevokedById: createAuthSessionRevocationChecker(prisma), uoaDirectoryRefreshDeps: transport,
    authorizeUoaRequest: (organization, sessionIdentity, scope) =>
      authorizeUoaRequest(organization, sessionIdentity, { ...scope, ...transport }),
  })
  registerGlobalAuthHook(app, { config, prisma, authenticateRequest: admission,
    rateLimiter: new RateLimiter(prisma, undefined, 0) })
  let escaped: UoaOrgMeRequestScope | undefined
  app.addHook('preHandler', async (request) => {
    if (request.actorContext) escaped = requestUoaReadOf(request.actorContext)
  })
  const deps = { ...routeDeps(prisma), uoaEntitlementsDeps: transport }
  registerThreadActivityRoutes(app, deps)
  registerUnreadDirectMessageRoutes(app, deps)
  const get = (url: string, token = session.token) => app.inject({ url,
    headers: { authorization: `Bearer ${token}` } })
  for (const url of ['/api/threads/activity?limit=25', '/api/threads/activity/summary',
    '/api/direct-messages/unread/summary']) {
    const before = calls
    const result = await get(url)
    assert.equal(result.statusCode, 200, result.body)
    assert.equal(calls, before + 1, 'admission, directory and disclosure share the same live signed read')
    if (url.includes('?')) {
      assert.ok(result.json().data.items.length > 0)
      assert.ok(result.json().data.items.every((row: { channelId: string }) =>
        fixture.channels.slice(0, 2).some((channel) => channel.id === row.channelId)))
      assert.ok(!result.body.includes('Reply 4/23'), 'hidden newest reply remains withheld')
    } else assert.ok(result.json().data.unreadTotal > 0)
    assert.ok(escaped)
    assert.throws(() => readUoaOrgMe({ authBaseUrl: env.UOA_BASE_URL, sourceDomain: env.UOA_DOMAIN,
      configUrl: env.UOA_CONFIG_URL, kid: env.UOA_CONFIG_JWT_KID, clientSecret: env.UOA_CLIENT_SECRET,
      privateKeyPem }, identity, transport, escaped), UoaOrgMeRequestScopeError)
  }
  selectedTeamHeld = false
  for (const url of ['/api/threads/activity?limit=25', '/api/threads/activity/summary',
    '/api/direct-messages/unread/summary']) {
    const before = calls
    const retired = await get(url)
    assert.equal(retired.statusCode, 200, retired.body)
    assert.equal(calls, before + 1, 'each next request rechecks the retired team with one live signed read')
    assert.deepEqual(retired.json().data, url.includes('?') ? { items: [], unreadTotal: 0 } : { unreadTotal: 0 })
    if (url.includes('?')) assert.equal(retired.json().meta.hasMore, false)
    assert.equal(retired.body.includes('Reply '), false)
    assert.equal(retired.body.includes('Root '), false)
    for (const rootId of fixture.rootIds) assert.equal(retired.body.includes(rootId), false)
  }
  selectedTeamHeld = true
  const beforeRestored = calls
  const restored = await get('/api/threads/activity?limit=25')
  assert.equal(restored.statusCode, 200, restored.body)
  assert.equal(calls, beforeRestored + 1)
  assert.ok(restored.json().data.items.length > 0)
  const switched = issueSessionToken({ ...claims, team: fixture.teams[1]!.id,
    uoaIdentity: { ...identity, teamId: otherTeam } }, secret, 60, session.sessionId)
  const sibling = await get('/api/threads/activity?limit=25', switched.token)
  assert.equal(sibling.statusCode, 200, sibling.body)
  assert.equal(sibling.json().data.items.length, 2)
  revoked = true
  const beforeRevoked = calls
  assert.equal((await get('/api/direct-messages/unread/summary')).statusCode, 403)
  assert.equal(calls, beforeRevoked + 1)
})
