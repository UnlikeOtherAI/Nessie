import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { loadConfig } from '@nessie/config'
import { readUoaOrgMe, resolveLiveEntitlements, UoaOrgMeRequestScopeError,
  type PinnedFetch, type UoaOrgMeRequestScope } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { issueSessionToken } from '../src/auth/session.js'
import { registerGlobalAuthHook } from '../src/lib/global-auth-hook.js'
import { createRequestAdmission, getAuthorizationToken } from '../src/lib/request-admission.js'
import { authorizeUoaRequest } from '../src/services/uoa-request-authorization.js'
import { beginRequestUoaRead, requestUoaReadOf, retireRequestUoaRead } from '../src/services/request-uoa-read.js'
import { clearUoaTeamDirectoryCache, readUoaTeamDirectory } from '../src/services/uoa-directory-cache.js'
import { clearUoaDirectoryRefreshState } from '../src/services/uoa-directory-refresh.js'
import { registerAuthMeRoute } from '../src/routes/auth-me.js'
import { admitsUoaSelectedTeam } from '../src/services/uoa-selected-team-admission.js'

const id = '11111111-1111-4111-8111-111111111111'
const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8', format: 'pem',
}).toString()
const identity = { organizationId: 'uoa-org', subject: 'reader', teamId: 'uoa-team', tokenVersion: 1 }
const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config', kid: 'test', clientSecret: 'fixture', privateKeyPem }
Object.assign(process.env, {
  UOA_BASE_URL: settings.authBaseUrl, UOA_DOMAIN: settings.sourceDomain, UOA_CONFIG_URL: settings.configUrl,
  UOA_CLIENT_SECRET: settings.clientSecret, UOA_CONFIG_JWT_KID: settings.kid,
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKeyPem).toString('base64'),
  UOA_JWKS_URL: 'https://nessie.test/jwks', UOA_REDIRECT_URL: 'https://nessie.test/callback',
})

test('HTTP GET admission and canonical entitlement read share one UOA call, then retirement and revocation apply', async (t) => {
  clearUoaTeamDirectoryCache()
  clearUoaDirectoryRefreshState()
  t.after(() => { clearUoaTeamDirectoryCache(); clearUoaDirectoryRefreshState() })
  let calls = 0
  let revoked = false
  let teamMember = true
  let organizationWide = false
  const transport = { resolveHost: async () => ['93.184.216.34'], fetchImpl: (async () => {
    calls += 1
    return new Response(JSON.stringify(revoked ? { code: 'ACCESS_DENIED' } : {
      org: { org_id: identity.organizationId, org_role: 'member', teams: teamMember ? [identity.teamId] : [],
        team_roles: { [identity.teamId]: 'owner' },
        team_directory: [{ orgId: identity.organizationId, teamId: identity.teamId, name: 'UOA team' }] },
    }), { status: revoked ? 403 : 200 })
  }) as PinnedFetch }
  const prisma = {
    user: { findUnique: async () => ({ id, uoaSub: identity.subject, tokenVersion: 0,
      email: 'reader@example.test', displayName: 'Reader', superAdmin: false }) },
    organization: { findUnique: async () => ({ externalOrgId: identity.organizationId }) },
    organizationMember: { findUnique: async () => ({ role: 'member', deactivatedAt: null }), findMany: async () => [] },
    projectMember: { findMany: async () => [] }, teamMember: { findMany: async () => [] },
    refreshToken: { findFirst: async () => ({ id: 'active-session' }) },
    productAccountLink: { findUnique: async () => ({ status: 'linked', uoaSub: identity.subject, uoaTokenVersion: 1 }) },
    team: { findFirst: async ({ where }: { where: unknown }) => {
      assert.deepEqual(where, { id, externalOrgId: identity.organizationId,
        project: { organizationId: id }, systemManaged: false })
      return { externalTeamId: identity.teamId, organizationWide }
    },
      findMany: async () => [{ id, externalOrgId: identity.organizationId, externalTeamId: identity.teamId,
      project: { organization: { name: 'UOA organisation' } } }] },
  } as unknown as PrismaClient
  const secret = 'synthetic-request-proof-secret'
  const token = (await issueSessionToken({ sub: id, org: id, proj: id, team: id, roles: ['member'],
    providerId: 'uoa', providerType: 'uoa', tv: 0, uoaIdentity: identity }, secret, 60)).token
  const config = loadConfig({ argv: [], env: { NESSIE_MODE: 'local' } })
  const admit = createRequestAdmission({ authSecret: secret, config, getAuthorizationToken,
    isSessionRevokedById: async () => false, prisma,
    uoaDirectoryRefreshDeps: transport,
    authorizeUoaRequest: (org, session, scope) => authorizeUoaRequest(org, session, { ...scope, ...transport }),
  })
  const app = Fastify()
  t.after(() => app.close())
  registerGlobalAuthHook(app, { config, prisma, authenticateRequest: admit,
    rateLimiter: { guard: async () => ({ allowed: true }) } as never })
  registerAuthMeRoute(app, { authenticateRequest: admit, getAuthorizationToken,
    resolveBootstrapState: async () => null, prisma, config })
  app.get('/api/organization/current', { config: { sessionAuthority: 'organization', reuseUoaRead: true } },
    async (request) => {
      assert.ok(request.actorContext)
      assert.deepEqual(request.actorContext.tenant, { organizationId: id })
      assert.equal(requestUoaReadOf(request.actorContext), undefined)
      assert.throws(() => beginRequestUoaRead(request.actorContext!), UoaOrgMeRequestScopeError)
      return { organization: true }
    })
  let resourceReads = 0
  let escaped: UoaOrgMeRequestScope | undefined
  const handle = async (request: Parameters<typeof admit>[0]) => {
    resourceReads += 1
    assert.ok(request.actorContext)
    escaped = requestUoaReadOf(request.actorContext)
    const result = await resolveLiveEntitlements(prisma, {
      organizationId: id, userId: id, uoaIdentity: identity, uoaReadScope: escaped,
    }, { ...transport, settings })
    return { kind: result.kind, scoped: Boolean(escaped) }
  }
  app.get('/api/proof', { config: { reuseUoaRead: true } }, handle)
  app.post('/api/proof', { config: { reuseUoaRead: true } }, handle)
  app.get('/api/unscoped', handle)
  const headers = { authorization: `Bearer ${token}` }
  const read = await app.inject({ url: '/api/proof', headers })
  assert.equal(read.statusCode, 200, read.body)
  assert.deepEqual(read.json(), { kind: 'uoa', scoped: true })
  assert.equal(calls, 1, 'the service reuses admission, rather than starting its own UOA read')
  assert.equal(readUoaTeamDirectory(id), undefined,
    'authorization proves access but does not populate the display-only directory cache')
  assert.ok(escaped)
  assert.throws(() => readUoaOrgMe(settings, identity, transport, escaped), UoaOrgMeRequestScopeError)
  const write = await app.inject({ method: 'POST', url: '/api/proof', headers })
  assert.deepEqual(write.json(), { kind: 'uoa', scoped: false })
  assert.equal(calls, 3, 'write requests retain their own fresh downstream checks')
  const upgraded = await app.inject({ url: '/api/proof', headers: { ...headers, upgrade: 'websocket' } })
  assert.deepEqual(upgraded.json(), { kind: 'uoa', scoped: false })
  assert.equal(calls, 5, 'upgraded requests never retain admission authority')
  const unscoped = await app.inject({ url: '/api/unscoped', headers })
  assert.deepEqual(unscoped.json(), { kind: 'uoa', scoped: false })
  assert.equal(calls, 7, 'unreviewed streaming/other GETs never receive reusable authority')
  const beforeRemoval = resourceReads
  teamMember = false
  const removed = await app.inject({ url: '/api/proof', headers })
  assert.equal(removed.statusCode, 403, removed.body)
  assert.equal(calls, 8, 'an org proof and stale team role never replace live selected-team membership')
  organizationWide = true
  const orgWide = await app.inject({ url: '/api/proof', headers })
  assert.equal(orgWide.statusCode, 403, orgWide.body)
  assert.equal(orgWide.json().error.code, 'UOA_SELECTED_TEAM_REQUIRED')
  assert.equal(resourceReads, beforeRemoval, 'neither local flag nor stale roles reach resource reads')
  assert.equal(calls, 9, 'a local organisation-wide flag never replaces actual UOA team membership')
  organizationWide = false
  teamMember = true
  const restored = await app.inject({ url: '/api/proof', headers })
  assert.equal(restored.statusCode, 200, restored.body)
  assert.equal(calls, 10, 'restored membership is checked on the next fresh request')
  revoked = true
  const next = await app.inject({ url: '/api/proof', headers })
  assert.equal(next.statusCode, 403)
  assert.equal(calls, 11)
  revoked = false
  teamMember = false
  const organizationRead = await app.inject({ url: '/api/organization/current', headers })
  assert.equal(organizationRead.statusCode, 200, organizationRead.body)
  const me = await app.inject({ url: '/api/auth/me', headers })
  assert.equal(me.statusCode, 401, me.body)
  assert.equal(me.json().error.code, 'REFRESH_REAUTH_REQUIRED')
  assert.equal(me.json().data, undefined, 'a refused selected context cannot activate saved content through Me')
  assert.equal(resourceReads, beforeRemoval + 1, 'recovery reads do not execute resource handlers')
})

test('selected-team admission requires an admitted exact binding, not local roles', async () => {
  const queries: unknown[] = []
  let team: { externalTeamId: string | null; organizationWide: boolean } | null = null
  const prisma = { team: { findFirst: async (query: unknown) => {
    queries.push(query)
    return team
  } } } as unknown as PrismaClient
  const allowed = { status: 'allowed' as const, role: 'owner', externalTeamIds: [identity.teamId],
    teamRoles: { [identity.teamId]: 'owner' } }
  assert.equal(await admitsUoaSelectedTeam(prisma,
    { organizationId: id, externalOrganizationId: identity.organizationId }, allowed), false)
  assert.equal(queries.length, 0)
  const input = { organizationId: id, teamId: id, externalOrganizationId: identity.organizationId }
  assert.equal(await admitsUoaSelectedTeam(prisma, input, allowed), false)
  assert.deepEqual(queries[0], { where: { id, externalOrgId: identity.organizationId,
    project: { organizationId: id }, systemManaged: false },
    select: { externalTeamId: true } })
  team = { externalTeamId: null, organizationWide: false }
  assert.equal(await admitsUoaSelectedTeam(prisma, input, allowed), false)
  team = { externalTeamId: 'another-team', organizationWide: false }
  assert.equal(await admitsUoaSelectedTeam(prisma, input, allowed), false)
  team = { externalTeamId: identity.teamId, organizationWide: false }
  assert.equal(await admitsUoaSelectedTeam(prisma, input, allowed), true)
  team.organizationWide = true
  assert.equal(await admitsUoaSelectedTeam(prisma, input, { ...allowed, externalTeamIds: [] }), false)
  assert.equal(await admitsUoaSelectedTeam(prisma, input, { ...allowed, externalTeamIds: undefined }), false)
  assert.equal(await admitsUoaSelectedTeam(prisma, input, { ...allowed, externalTeamIds: [null] } as never), false)
})

test('request proof binds the original actor, organisation, selected team and identity', () => {
  for (const mutate of [
    (actor: ReturnType<typeof AuthorizedActionContextSchema.parse>) => { actor.actionContext.effectiveUserId = '22222222-2222-4222-8222-222222222222' as typeof actor.actor.actorId },
    (actor: ReturnType<typeof AuthorizedActionContextSchema.parse>) => { actor.actor.actorId = '22222222-2222-4222-8222-222222222222' as typeof actor.actor.actorId },
    (actor: ReturnType<typeof AuthorizedActionContextSchema.parse>) => { actor.tenant.organizationId = '22222222-2222-4222-8222-222222222222' as typeof actor.tenant.organizationId },
    (actor: ReturnType<typeof AuthorizedActionContextSchema.parse>) => { actor.tenant.teamId = '22222222-2222-4222-8222-222222222222' as typeof actor.tenant.teamId },
    (actor: ReturnType<typeof AuthorizedActionContextSchema.parse>) => { actor.actionContext.uoaIdentity = { ...identity, subject: 'other' } },
  ]) {
    const actor = AuthorizedActionContextSchema.parse({ actor: { actorId: id, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'proof-test', uoaIdentity: identity } })
    const scope = beginRequestUoaRead(actor)
    assert.equal(requestUoaReadOf(actor), scope)
    assert.equal(requestUoaReadOf(AuthorizedActionContextSchema.parse(actor)), undefined, 'clones do not inherit request authority')
    mutate(actor)
    assert.throws(() => requestUoaReadOf(actor), UoaOrgMeRequestScopeError)
    retireRequestUoaRead(actor)
    assert.equal(requestUoaReadOf(actor), undefined)
  }
})
