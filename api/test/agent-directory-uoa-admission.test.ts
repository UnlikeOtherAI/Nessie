import assert from 'node:assert/strict'
import { generateKeyPairSync, verify } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import type { Prisma, PrismaClient } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PinnedFetch } from '@nessie/runtime'
import { issueSessionToken } from '../src/auth/session.js'
import { registerGlobalAuthHook } from '../src/lib/global-auth-hook.js'
import { registerAgentIndexRoutes } from '../src/routes/agent-index.js'
import { createRequestAdmission, getAuthorizationToken } from '../src/services/request-admission.js'
import { authorizeUoaRequest } from '../src/services/uoa-request-authorization.js'
import { RateLimiter } from '../src/services/rate-limit.js'
import { clearUoaDirectoryRefreshState } from '../src/services/uoa-directory-refresh.js'
import { clearUoaTeamDirectoryCache } from '../src/services/uoa-directory-cache.js'

const id = (suffix: number) => `11111111-1111-4111-8111-${String(suffix).padStart(12, '0')}`
const userId = id(1)
const organizationId = id(2)
const teamIds = [id(3), id(4)]
const identity = { organizationId: 'shell-uoa-org', subject: 'shell-uoa-reader', teamId: 'shell-uoa-one', tokenVersion: 7 }
const externalTeams = [identity.teamId, 'shell-uoa-two']
const at = new Date('2026-10-16T09:00:00Z')

test('real signed HTTP admission and compact/detail reads share fresh UOA proof; revocation reaches neither source', async (t) => {
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
    configUrl: 'https://nessie.test/config', kid: 'shell-proof', clientSecret: 'synthetic-shell-proof',
    privateKeyPem: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() }
  const env = { UOA_BASE_URL: settings.authBaseUrl, UOA_DOMAIN: settings.sourceDomain,
    UOA_CONFIG_URL: settings.configUrl, UOA_CLIENT_SECRET: settings.clientSecret,
    UOA_CONFIG_JWT_KID: settings.kid,
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(settings.privateKeyPem).toString('base64'),
    UOA_JWKS_URL: 'https://nessie.test/jwks', UOA_REDIRECT_URL: 'https://nessie.test/callback' }
  const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]))
  Object.assign(process.env, env)
  clearUoaTeamDirectoryCache(); clearUoaDirectoryRefreshState()
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    clearUoaTeamDirectoryCache(); clearUoaDirectoryRefreshState()
  })
  let upstreamCalls = 0
  let upstreamStatus = 200
  let role = 'admin'
  let selectedTeam = 0
  let selectedTeamMember = true
  let selectedTeamBound = true
  let systemManaged = false
  const transport = { resolveHost: async () => ['93.184.216.34'], fetchImpl: (async (url, init) => {
    upstreamCalls += 1
    assert.equal(new URL(url).pathname, '/org/me')
    const assertion = new Headers(init?.headers).get('x-uoa-subject-assertion')
    assert.ok(assertion)
    const [header, payload, signature] = assertion.split('.')
    assert.equal(verify('RSA-SHA256', Buffer.from(`${header}.${payload}`), pair.publicKey,
      Buffer.from(signature!, 'base64url')), true)
    const claims = JSON.parse(Buffer.from(payload!, 'base64url').toString())
    assert.equal(claims.sub, identity.subject)
    assert.equal(claims.tv, identity.tokenVersion)
    assert.equal(claims.active.orgId, identity.organizationId)
    assert.equal(claims.active.teamId, externalTeams[selectedTeam])
    return new Response(JSON.stringify(upstreamStatus === 200 ? {
      org: { org_id: identity.organizationId, org_role: role,
        teams: selectedTeamMember ? externalTeams : externalTeams.filter((_, index) => index !== selectedTeam),
        team_roles: { [externalTeams[0]!]: 'member', [externalTeams[1]!]: 'member' },
        team_directory: externalTeams.map((teamId) => ({ orgId: identity.organizationId, teamId, name: teamId })) },
    } : { code: 'ACCESS_DENIED' }), { status: upstreamStatus })
  }) as PinnedFetch }
  let directoryReads = 0
  let detailReads = 0
  const row = () => ({ id: id(10 + selectedTeam), teamId: teamIds[selectedTeam], name: 'Entitled agent',
    role: 'Research', status: 'idle', visibility: 'team', agentKind: 'shared', systemManaged,
    systemSlug: systemManaged ? 'agent-designer' : null,
    parentAgentId: null, ownerUserId: userId, surfacePolicy: 'shared', delegationMode: 'none',
    provider: null, model: null, modelSubscriptionId: null, avatarAttachmentId: null,
    createdAt: at, updatedAt: at, todosEnabled: false, bindings: [], messages: [], runs: [],
    systemPrompt: 'Actual owning configuration', effort: 'medium', toolPolicy: { browser_open: true } })
  // This is a database projection double, never an authority double: the real
  // request admission, JWT verifier, UOA parser and entitlement reader run below.
  // PostgreSQL selected-team/private-owner exclusion is covered separately.
  const prisma = {
    user: { findUnique: async () => ({ id: userId, tokenVersion: 0, email: 'fixture@example.test',
      displayName: 'Copied local profile must not enter agent directory' }) },
    organization: { findUnique: async () => ({ externalOrgId: identity.organizationId }) },
    organizationMember: { findUnique: async () => ({ role: 'owner', deactivatedAt: null }), findMany: async () => [] },
    projectMember: { findMany: async () => [] }, teamMember: { findMany: async () => [] },
    refreshToken: { findFirst: async () => ({ id: 'active-fixture-session' }) },
    productAccountLink: { findUnique: async () => ({ status: 'linked', uoaSub: identity.subject, uoaTokenVersion: 7 }) },
    team: { findFirst: async (query: { where: Prisma.TeamWhereInput; select: Prisma.TeamSelect }) => {
      assert.deepEqual(query, { where: { id: teamIds[selectedTeam], externalOrgId: identity.organizationId,
        project: { organizationId }, systemManaged: false }, select: { externalTeamId: true } })
      return selectedTeamBound ? { externalTeamId: externalTeams[selectedTeam] } : null
    }, findMany: async () => teamIds.map((teamId, index) => ({ id: teamId,
      externalOrgId: identity.organizationId, externalTeamId: externalTeams[index],
      project: { organization: { name: 'Fixture organisation' } } })) },
    agent: {
      findMany: async (query: { where: Prisma.AgentWhereInput; select: Prisma.AgentSelect }) => {
        directoryReads += 1
        assert.ok(JSON.stringify(query.where).includes(teamIds[selectedTeam]!))
        assert.ok(Array.isArray(query.where.OR))
        assert.equal(query.where.OR.length, role === 'admin' ? 3 : 2, 'fresh UOA role replaces local/token owner')
        assert.ok(!('ownerMembership' in query.select))
        assert.ok(!('systemPrompt' in query.select))
        const directoryRow = Object.fromEntries(Object.entries(row())
          .filter(([key]) => key !== 'systemPrompt' && key !== 'effort'))
        return [directoryRow]
      },
      findFirst: async (query: { where: Prisma.AgentWhereInput; include: Prisma.AgentInclude }) => {
        detailReads += 1
        assert.ok(JSON.stringify(query.where).includes(teamIds[selectedTeam]!))
        assert.ok(Array.isArray(query.where.OR))
        assert.equal(query.where.OR.length, role === 'admin' ? 3 : 2)
        assert.ok(!('ownerMembership' in query.include))
        return query.where.id === id(10 + selectedTeam) ? row() : null
      },
    },
  } as unknown as PrismaClient
  const secret = 'synthetic-shell-admission-secret'
  const config = loadConfig({ argv: [], env: { NESSIE_MODE: 'local' } })
  const admission = createRequestAdmission({ authSecret: secret, config, getAuthorizationToken, prisma,
    isSessionRevokedById: async () => false, uoaDirectoryRefreshDeps: transport,
    authorizeUoaRequest: (org, session, scope) => authorizeUoaRequest(org, session, { ...scope, ...transport }) })
  const app = Fastify()
  const limiter = new RateLimiter(prisma)
  t.mock.method(limiter, 'guard', async () => ({ allowed: true as const }))
  registerGlobalAuthHook(app, { config, prisma, authenticateRequest: admission, rateLimiter: limiter })
  registerAgentIndexRoutes(app, { prisma, entitlementReadDeps: { ...transport, settings },
    requireActorContext: (request, reply) => {
      if (request.actorContext) return request.actorContext
      reply.code(401).send(); return null
    },
    requireUserActor: (context): context is AuthorizedActionContext & {
      actor: AuthorizedActionContext['actor'] & { actorType: 'user' }
    } => context.actor.actorType === 'user',
  })
  t.after(() => app.close())
  const get = async (path: string) => {
    const token = (await issueSessionToken({ sub: userId, org: organizationId,
      proj: id(5), team: teamIds[selectedTeam]!,
      roles: ['owner'], providerId: 'uoa', providerType: 'uoa', tv: 0,
      uoaIdentity: { ...identity, teamId: externalTeams[selectedTeam]! } }, secret, 60)).token
    return app.inject({ url: path, headers: { authorization: `Bearer ${token}` } })
  }
  for (systemManaged of [false, true]) {
    for (selectedTeam = 0; selectedTeam < 2; selectedTeam += 1) {
      role = selectedTeam === 0 ? 'admin' : 'member'
      const before = upstreamCalls
      const directory = await get('/api/agents/directory')
      assert.equal(directory.statusCode, 200, directory.body)
      assert.equal(upstreamCalls - before, 1, 'admission and directory share one scoped fresh UOA read')
      assert.equal(directory.json().data[0].teamId, teamIds[selectedTeam])
      assert.ok(!directory.body.includes('Actual owning configuration'))
      assert.ok(!directory.body.includes('Copied local profile'))
      const detail = await get(`/api/agents/${id(10 + selectedTeam)}`)
      assert.equal(detail.statusCode, 200, detail.body)
      assert.equal(upstreamCalls - before, 2, 'a later detail request obtains its own fresh proof')
      assert.equal(detail.json().data.systemPrompt, 'Actual owning configuration')
      for (const record of [directory.json().data[0], detail.json().data]) {
        for (const field of ['status', 'lastActivityAt', 'updatedAt']) {
          assert.equal(field in record, !systemManaged, field)
        }
      }
    }
  }
  selectedTeam = 0
  role = 'admin'
  const sourceCounts = [directoryReads, detailReads]
  for (const missing of ['membership', 'binding']) {
    selectedTeamMember = missing !== 'membership'
    selectedTeamBound = missing !== 'binding'
    for (const path of ['/api/agents/directory', `/api/agents/${id(10)}`]) {
      const before = upstreamCalls
      const response = await get(path)
      assert.equal(response.statusCode, 403, response.body)
      assert.equal(response.json().error.code, 'UOA_SELECTED_TEAM_REQUIRED')
      assert.equal(upstreamCalls - before, 1, 'org access and stale team roles cannot replace current membership/binding')
      assert.deepEqual([directoryReads, detailReads], sourceCounts)
      assert.ok(!response.body.includes('Entitled agent') && !response.body.includes('Actual owning configuration'))
    }
  }
  selectedTeamMember = true
  selectedTeamBound = true
  for (upstreamStatus of [403, 503]) {
    for (const path of ['/api/agents/directory', `/api/agents/${id(10)}`]) {
      const before = upstreamCalls
      const response = await get(path)
      assert.equal(response.statusCode, upstreamStatus)
      assert.equal(upstreamCalls - before, 1)
      assert.deepEqual([directoryReads, detailReads], sourceCounts)
      assert.ok(!response.body.includes('Entitled agent') && !response.body.includes('Actual owning configuration'))
    }
  }
})
