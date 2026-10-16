import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, verify } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { Prisma, PrismaClient } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import { createFileService, getStorage, resolveLiveEntitlements, type PinnedFetch } from '@nessie/runtime'
import { issueSessionToken } from '../src/auth/session.js'
import { registerGlobalAuthHook } from '../src/lib/global-auth-hook.js'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { createKnowledgeAccess } from '../src/routes/knowledge-base-access.js'
import { registerKnowledgeSpaceRoutes } from '../src/routes/knowledge-spaces.js'
import { createRequestAdmission, getAuthorizationToken } from '../src/services/request-admission.js'
import { authorizeUoaRequest } from '../src/services/uoa-request-authorization.js'
import { RateLimiter } from '../src/services/rate-limit.js'
import { clearUoaDirectoryRefreshState } from '../src/services/uoa-directory-refresh.js'
import { clearUoaTeamDirectoryCache } from '../src/services/uoa-directory-cache.js'
import { createAuthSessionRevocationChecker } from '../src/services/auth-session-registry.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('signed spaces HTTP reads share one fresh UOA proof and refuse retired selected teams before SQL', async t => {
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
  const organizationId = randomUUID(), userId = randomUUID(), missingTeamId = randomUUID()
  const teams = [randomUUID(), randomUUID()], projects = [randomUUID(), randomUUID()]
  const externalOrgId = `pagination-${randomUUID()}`
  const externalTeams = [`one-${randomUUID()}`, `two-${randomUUID()}`]
  const subject = `subject-${randomUUID()}`
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
    configUrl: 'https://nessie.test/config', kid: 'pagination-proof', clientSecret: 'synthetic-pagination-proof',
    privateKeyPem: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() }
  const env = { UOA_BASE_URL: settings.authBaseUrl, UOA_DOMAIN: settings.sourceDomain,
    UOA_CONFIG_URL: settings.configUrl, UOA_CLIENT_SECRET: settings.clientSecret,
    UOA_CONFIG_JWT_KID: settings.kid,
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(settings.privateKeyPem).toString('base64'),
    UOA_JWKS_URL: 'https://nessie.test/jwks', UOA_REDIRECT_URL: 'https://nessie.test/callback' }
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]))
  Object.assign(process.env, env)
  clearUoaTeamDirectoryCache(); clearUoaDirectoryRefreshState()
  const app = Fastify()
  t.after(async () => {
    await app.close()
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    clearUoaTeamDirectoryCache(); clearUoaDirectoryRefreshState()
  })
  await prisma.organization.create({ data: { id: organizationId, name: 'Signed spaces fixture', externalOrgId } })
  // Synthetic existing principal reference, never copied from an upstream human profile.
  await prisma.user.create({ data: { id: userId, email: `${userId}@reference.invalid`, displayName: '' } })
  await prisma.organizationMember.create({ data: { organizationId, userId, role: 'owner' } })
  for (let index = 0; index < teams.length; index++) {
    await prisma.project.create({ data: { id: projects[index], organizationId, name: `Project ${index}` } })
    await prisma.team.create({ data: { id: teams[index], projectId: projects[index]!, name: `Team ${index}`,
      externalOrgId, externalTeamId: externalTeams[index] } })
    await prisma.project.update({ where: { id: projects[index] }, data: { teamId: teams[index] } })
    await prisma.projectMember.create({ data: { projectId: projects[index]!, userId, role: 'member' } })
    await prisma.teamMember.create({ data: { teamId: teams[index]!, userId, role: 'member' } })
  }
  await prisma.integratedProduct.upsert({ where: { slug: 'nessie' }, update: {}, create: {
    slug: 'nessie', name: 'Nessie', summary: 'Product', category: 'project_management',
    authMode: 'uoa_sso', defaultInstallState: 'native',
  } })
  await prisma.productAccountLink.create({ data: { organizationId, userId, productSlug: 'nessie',
    status: 'linked', uoaSub: subject, uoaTokenVersion: 7 } })
  const rule = await prisma.policyRule.create({ data: { organizationId, scope: 'organization', scopeId: organizationId,
    resourceType: 'knowledge_space', action: 'view', effect: 'allow', createdBy: userId } })
  await prisma.policyBinding.create({ data: { policyRuleId: rule.id, actorType: 'role', actorId: '*' } })
  const at = new Date('2026-10-16T09:00:00Z')
  const expected = [Array.from({ length: 237 }, () => randomUUID()).sort().reverse(), [randomUUID()]]
  await prisma.knowledgeSpace.createMany({ data: expected.flatMap((ids, team) => ids.map(id => ({
    id, organizationId, projectId: projects[team], teamId: teams[team], name: `Owned ${team} ${id}`,
    visibility: 'organization' as const, createdBy: userId, createdAt: at, updatedAt: at,
  }))) })
  await prisma.knowledgeSpace.createMany({ data: [
    { id: randomUUID(), teamId: null, visibility: 'organization' as const, name: 'Readable project-owned' },
    { id: randomUUID(), teamId: teams[0], visibility: 'private' as const, name: 'Unreadable private' },
  ].map(row => ({ ...row, organizationId, projectId: projects[0], createdBy: randomUUID() })) })
  let selected = 0, role = 'member', roster = [...externalTeams], upstreamCalls = 0, providerReads = 0
  const queries: string[] = []
  let finishMarker: (() => void) | null = null
  prisma.$on('query', event => {
    queries.push(event.query)
    if (event.query.includes('AS spaces_admission_log_marker')) finishMarker?.()
  })
  const drain = async () => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const logged = new Promise<void>((resolve, reject) => {
      finishMarker = resolve
      timer = setTimeout(() => reject(new Error('Spaces admission query log did not drain')), 10_000)
    })
    try { await prisma.$queryRaw(Prisma.sql`SELECT 1 AS spaces_admission_log_marker`); await logged }
    finally { clearTimeout(timer); finishMarker = null }
  }
  const transport = { resolveHost: async () => ['93.184.216.34'], fetchImpl: (async (url, init) => {
    upstreamCalls++
    assert.equal(new URL(url).pathname, '/org/me')
    const assertion = new Headers(init?.headers).get('x-uoa-subject-assertion')
    assert.ok(assertion)
    const [header, payload, signature] = assertion.split('.')
    assert.equal(verify('RSA-SHA256', Buffer.from(`${header}.${payload}`), pair.publicKey,
      Buffer.from(signature!, 'base64url')), true)
    const claims = JSON.parse(Buffer.from(payload!, 'base64url').toString())
    assert.equal(claims.sub, subject)
    assert.equal(claims.tv, 7)
    assert.equal(claims.active.orgId, externalOrgId)
    assert.equal(claims.active.teamId, externalTeams[selected])
    return new Response(JSON.stringify({ org: { org_id: externalOrgId, org_role: role, teams: roster,
      team_roles: Object.fromEntries(roster.map(id => [id, 'member'])),
      team_directory: roster.map(teamId => ({ orgId: externalOrgId, teamId, name: teamId })) } }), { status: 200 })
  }) as PinnedFetch }
  const config = loadConfig({ argv: [], env: { NESSIE_MODE: 'local' } })
  const secret = 'synthetic-pagination-session-secret'
  const checkSessionRevocation = createAuthSessionRevocationChecker(prisma)
  const admission = createRequestAdmission({ authSecret: secret, config, getAuthorizationToken, prisma,
    isSessionRevokedById: checkSessionRevocation, uoaDirectoryRefreshDeps: transport,
    authorizeUoaRequest: (org, identity, scope) => authorizeUoaRequest(org, identity, { ...scope, ...transport }) })
  const limiter = new RateLimiter(prisma)
  t.mock.method(limiter, 'guard', async () => ({ allowed: true as const }))
  registerGlobalAuthHook(app, { config, prisma, authenticateRequest: admission, rateLimiter: limiter })
  registerApiErrorHandler(app)
  const provider = createNativeKnowledgeProvider(prisma)
  const listSpaces = provider.listSpaces.bind(provider)
  provider.listSpaces = async input => {
    providerReads++
    assert.equal(input.teamOwnedOnly, true)
    assert.equal(input.viewer?.team?.teamId, teams[selected])
    assert.equal(input.viewer?.organizationRole, role, 'fresh UOA role replaces stale local/token owner')
    assert.equal(input.viewer?.bypass, false)
    return listSpaces(input)
  }
  const access = createKnowledgeAccess({ prisma, knowledgeProvider: provider, sharedModelClient: null,
    fileService: createFileService({ prisma, storage: getStorage(config.storage),
      maxUploadBytes: config.storage.maxUploadBytes }),
    resolveLiveEntitlements: (client, input) => resolveLiveEntitlements(client, input, { ...transport, settings }) })
  registerKnowledgeSpaceRoutes(app, { prisma, requireActorContext: (request, reply) => {
    if (request.actorContext) return request.actorContext
    reply.code(401).send(); return null
  } }, access)
  const sid = randomUUID()
  await prisma.authSession.create({ data: { id: sid, userId } })
  await prisma.refreshToken.create({ data: { userId, familyId: sid, sessionId: sid,
    tokenHash: randomUUID(), providerId: 'uoa', providerType: 'uoa', expiresAt: new Date(Date.now() + 60_000) } })
  const get = async (params: Record<string, string> = {}, team = teams[selected]!, upstreamReads = 1) => {
    const token = (await issueSessionToken({ sub: userId, org: organizationId, proj: projects[selected]!, team,
      roles: ['owner'], providerId: 'uoa', providerType: 'uoa', tv: 0,
      uoaIdentity: { organizationId: externalOrgId, teamId: externalTeams[selected]!, subject, tokenVersion: 7 },
    }, secret, 60, sid)).token
    const before = upstreamCalls
    const response = await app.inject({ url: '/api/knowledge-base/spaces?' +
      new URLSearchParams({ teamOwnedOnly: 'true', limit: '25', ...params }),
    headers: { authorization: `Bearer ${token}` } })
    assert.equal(upstreamCalls - before, upstreamReads, 'each admitted finite request shares one fresh /org/me proof')
    return response
  }
  for (role of ['member', 'admin']) for (selected of [0, 1]) {
    const first = await get({ teamId: teams[1 - selected]! })
    assert.equal(first.statusCode, 200, first.body)
    assert.equal(first.json().meta.total, expected[selected]!.length)
    assert.deepEqual(first.json().data.map((row: { id: string }) => row.id), expected[selected]!.slice(0, 25))
    assert.ok(!first.body.includes('Readable project-owned') && !first.body.includes('Unreadable private'))
    if (selected === 0) {
      const second = await get({ cursor: first.json().meta.nextCursor })
      assert.deepEqual(second.json().data.map((row: { id: string }) => row.id), expected[0]!.slice(25, 50))
      const previousPage = await get({ cursor: second.json().meta.prevCursor, direction: 'backward' })
      assert.deepEqual(previousPage.json().data.map((row: { id: string }) => row.id), expected[0]!.slice(0, 25))
      assert.equal((await get({ limit: '200' })).json().data.length, 200)
      assert.equal((await get({ limit: '201' })).statusCode, 400)
    }
    const admittedReads = providerReads
    roster = externalTeams.filter((_, index) => index !== selected)
    await drain()
    queries.length = 0
    const removed = await get()
    await drain()
    assert.equal(removed.statusCode, 403, removed.body)
    assert.equal(providerReads, admittedReads)
    assert.ok(!queries.some(query => query.includes('knowledge_spaces')), 'retirement refuses before resource SQL')
    roster = [...externalTeams]
    const restored = await get()
    assert.equal(restored.statusCode, 200, restored.body)
    assert.equal(restored.json().meta.total, expected[selected]!.length)
    const noTeamReads = providerReads
    assert.equal((await get({}, missingTeamId)).statusCode, 403, 'an unbound selected team is not an org-wide fallback')
    assert.equal(providerReads, noTeamReads)
  }
  selected = 0
  const beforeRevoked = providerReads
  await prisma.authSession.update({ where: { id: sid }, data: { revokedAt: new Date() } })
  checkSessionRevocation.invalidate(sid)
  assert.equal((await get({}, teams[0]!, 0)).statusCode, 401, 'the real registered session revocation also refuses')
  assert.equal(providerReads, beforeRevoked)
})
