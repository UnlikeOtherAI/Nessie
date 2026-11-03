import assert from 'node:assert/strict'
import { createPrivateKey, generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { loadConfig } from '@nessie/config'
import { createUoaHumanAdmission, createUoaAssuranceResolver, readUoaOrgMe, resolveLiveEntitlements,
  UoaOrgMeRequestScopeError, consumeActorHumanAuthority,
  type PinnedFetch, type UoaOrgMeRequestScope } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { PrismaClient } from '@prisma/client'
import { issueSessionToken } from '../src/auth/session.js'
import { registerGlobalAuthHook } from '../src/lib/global-auth-hook.js'
import { createRequestAdmission, getAuthorizationToken } from '../src/services/request-admission.js'
import { authorizeUoaRequest } from '../src/services/uoa-request-authorization.js'
import { beginRequestUoaRead, requestUoaReadOf, retireRequestUoaRead } from '../src/services/request-uoa-read.js'
import { registerAuthMeRoute } from '../src/routes/auth-me.js'
import { registerAgentConversationRoutes } from '../src/routes/agent-conversations.js'
import { admitsUoaSelectedTeam } from '../src/services/uoa-selected-team-admission.js'
import { registerTenantHostRoutes } from '../src/routes/tenant-hosts.js'

const id = randomUUID()
const encryption = 'request-authority-isolated-proof-key'
const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8', format: 'pem',
}).toString()
const identity = { organizationId: randomUUID(), subject: randomUUID(), teamId: randomUUID(), tokenVersion: 1,
  assuranceCredentialId: randomUUID() }
const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config', kid: 'test', clientSecret: 'fixture', privateKeyPem }
Object.assign(process.env, {
  UOA_BASE_URL: settings.authBaseUrl, UOA_DOMAIN: settings.sourceDomain, UOA_CONFIG_URL: settings.configUrl,
  UOA_CLIENT_SECRET: settings.clientSecret, UOA_CONFIG_JWT_KID: settings.kid,
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKeyPem).toString('base64'),
  UOA_JWKS_URL: 'https://nessie.test/jwks', UOA_REDIRECT_URL: 'https://nessie.test/callback',
})

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('one bounded UOA verdict per identity serves its window while local custody is checked per request',
  async (t) => {
  let calls = 0
  let assuranceCalls = 0
  // The admission factory's clock; UOA's own deadlines in this fixture are read on it too.
  let offset = 0
  const clock = () => Date.now() + offset
  const expireVerdict = () => { offset += 61_000 }
  let sessionRevoked = false
  let unavailable = false
  let role = 'owner'
  const extraProofIds: string[] = []
  let revoked = false
  let teamMember = true
  let addressReads = 0
  const transport = { resolveHost: async () => ['93.184.216.34'], fetchImpl: (async (url: URL) => {
    if (url.pathname === '/org/assurance/validate') {
      assuranceCalls += 1
      if (unavailable) return new Response('{}', { status: 503 })
      return new Response(JSON.stringify({ ok: true, active: true, assurance_id: 'request-proof', method: 'sso',
        policy_generation: 1, expires_at: new Date(clock() + 600_000).toISOString(),
        recheck_by: new Date(clock() + 60_000).toISOString() }), { status: 200 })
    }
    if (url.pathname.startsWith('/domain/')) {
      addressReads += 1
      const body = url.pathname === '/domain/organisations/resolve'
        ? { ok: true, org_id: identity.organizationId, org_name: 'Acme', org_slug: 'acme' }
        : url.pathname === '/domain/teams/resolve'
          ? { ok: true, org_id: identity.organizationId, team_id: identity.teamId }
          : url.pathname === `/domain/teams/${identity.teamId}/address`
            ? { ok: true, team_slug: 'design', org_slug: 'acme', team_name: 'Design', org_name: 'Acme' }
            : null
      assert.ok(body, `unexpected address request: ${url.pathname}`)
      return new Response(JSON.stringify(body), { status: 200 })
    }
    assert.equal(url.pathname, '/org/me')
    if (unavailable) return new Response('{}', { status: 503 })
    calls += 1
    return new Response(JSON.stringify(revoked ? { code: 'ACCESS_DENIED' } : {
      self_identity: { subject: identity.subject, display_name: 'Canonical reader', email: null, avatar_image_url: null },
      org: { org_id: identity.organizationId, org_role: role, teams: teamMember ? [identity.teamId] : [],
        team_roles: { [identity.teamId]: 'owner' },
        team_directory: [{ orgId: identity.organizationId, teamId: identity.teamId, name: 'UOA team' }] },
    }), { status: revoked ? 403 : 200 })
  }) as PinnedFetch }
  const prisma = new PrismaClient()
  await prisma.organization.create({ data: { id, externalOrgId: identity.organizationId } })
  await prisma.project.create({ data: { id, organizationId: id, name: 'Product project' } })
  await prisma.team.create({ data: { id, projectId: id, externalOrgId: identity.organizationId,
    externalTeamId: identity.teamId } })
  await prisma.user.create({ data: { id, uoaSub: identity.subject } })
  const agent = await prisma.agent.create({ data: {
    agentKind: 'personal_assistant', delegationMode: 'act_as_requesting_user',
    name: 'Scoped conversation reader', organizationId: id, projectId: id,
    surfacePolicy: 'dm_only', systemManaged: true, teamId: id,
  } })
  const home = await prisma.channel.create({ data: {
    dmKey: `pa:${id}:${id}`, label: 'Personal Assistant', organizationId: id,
    projectId: id, systemChannelType: 'personal_assistant', teamId: id,
    type: 'dm', visibility: 'private', members: { create: [{ userId: id }] },
  } })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: home.id } })
  t.after(async () => {
    await prisma.agentBinding.deleteMany({ where: { agentId: agent.id } })
    await prisma.channel.delete({ where: { id: home.id } })
    await prisma.agent.delete({ where: { id: agent.id } })
    await prisma.organization.delete({ where: { id } })
    await prisma.user.delete({ where: { id } })
    await prisma.uoaAssuranceCredential.deleteMany({
      where: { id: { in: [identity.assuranceCredentialId, ...extraProofIds] } },
    })
    await prisma.$disconnect()
  })
  const { issueRefreshToken } = await import('../src/services/refresh-token.js')
  const sid = randomUUID()
  await issueRefreshToken(prisma, { userId: id, organizationId: id, sessionId: sid,
    providerId: 'uoa', providerType: 'uoa', ttlSeconds: 600, encryption,
    uoaSession: { configUrl: settings.configUrl, identity, refreshToken: 'isolated-upstream-refresh',
      refreshTokenExpiresAt: new Date(Date.now() + 600_000), assurance: { id: identity.assuranceCredentialId,
        assuranceId: 'request-proof', reference: 'isolated-opaque-reference', clientDomain: settings.sourceDomain,
        expiresAt: new Date(Date.now() + 600_000) } } })
  const resolver = createUoaAssuranceResolver(prisma, encryption)
  const upstream = { ...transport, settings, assuranceResolver: resolver }
  const humanAuthority = createUoaHumanAdmission(prisma, upstream, clock)
  const secret = 'synthetic-request-proof-secret'
  const { createSessionIssuers } = await import('../src/services/session-issuers.js')
  const issuers = createSessionIssuers({ authSecret: secret, defaultProviderType: 'local-bootstrap', prisma,
    tokenTtlSeconds: 600, authorizeUoaRequest: (org, source) => authorizeUoaRequest(org, source, upstream) })
  const sourceSession = { userId: id, organizationId: id, projectId: id, teamId: id,
    providerId: 'uoa', providerType: 'uoa' as const, roles: ['owner'], uoaIdentity: identity, sessionId: sid }
  const issued = await issuers.buildSessionForUser(sourceSession)
  assert.deepEqual(issued.claims.roles, ['owner'], 'actual access issuance needs no copied membership')
  await assert.rejects(issuers.buildSessionForUser({ ...sourceSession, userId: randomUUID() }))
  const { confirmUoaDirectServiceAccess } = await import('../src/services/uoa-billing-client.js')
  const actorKey = { ...createPrivateKey(privateKeyPem).export({ format: 'jwk' }), kid: 'fixture-billing' }
  const billingEnv = { ...process.env, UOA_BASE_URL: settings.authBaseUrl, UOA_DOMAIN: settings.sourceDomain,
    NESSIE_API_PUBLIC_URL: 'https://api.nessie.test', UOA_BILLING_APP_KEY_NESSIE: `uoa_app_${'x'.repeat(32)}`,
    UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE: JSON.stringify(actorKey) }
  const billingSubject = { userId: identity.subject, organizationId: identity.organizationId,
    teamId: identity.teamId, tokenVersion: identity.tokenVersion,
    assuranceCredentialId: identity.assuranceCredentialId }
  let confirmed = false
  await confirmUoaDirectServiceAccess(billingSubject, { env: billingEnv, assuranceResolver: resolver,
    resolveHost: transport.resolveHost, fetchImpl: async (_url, init) => {
      const signed = new Headers(init?.headers).get('X-UOA-Actor')!
      const actor = JSON.parse(Buffer.from(signed.split('.')[1]!, 'base64url').toString())
      assert.equal(actor.iss, 'https://api.nessie.test')
      assert.equal(actor.assurance_ref, 'isolated-opaque-reference')
      confirmed = true
      return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } })
    } })
  assert.equal(confirmed, true, 'actor issuer is independent of the exact registered UOA client domain')
  await assert.rejects(confirmUoaDirectServiceAccess(billingSubject, {
    env: { ...billingEnv, UOA_DOMAIN: undefined }, assuranceResolver: resolver,
    fetchImpl: async () => { throw new Error('unscoped assurance must not leave the process') },
  }), error => (error as { statusCode?: number }).statusCode === 503)
  calls = 0

  const token = (await issueSessionToken({ sub: id, org: id, proj: id, team: id, roles: ['owner'],
    providerId: 'uoa', providerType: 'uoa', tv: 0, uoaIdentity: identity }, secret, 60, sid)).token
  const config = loadConfig({ argv: [], env: { NESSIE_MODE: 'local' } })
  const admit = createRequestAdmission({ authSecret: secret, config, getAuthorizationToken,
    isSessionRevokedById: async () => sessionRevoked, prisma,
    humanAuthority, uoaDirectoryRefreshDeps: upstream,
    authorizeUoaRequest: (org, session, scope) => authorizeUoaRequest(org, session, { ...scope, ...upstream }),
  })
  const app = Fastify()
  t.after(() => app.close())
  registerGlobalAuthHook(app, { config, prisma, authenticateRequest: admit,
    rateLimiter: { guard: async () => ({ allowed: true }) } as never })
  registerAuthMeRoute(app, { authenticateRequest: admit, getAuthorizationToken,
    resolveBootstrapState: async () => null, prisma, config })
  registerAgentConversationRoutes(app, { prisma, uoaReadDeps: upstream,
    requireActorContext: (request: { actorContext?: unknown }) => request.actorContext,
    requireUserActor: () => true,
  } as never)
  let hostScope: UoaOrgMeRequestScope | undefined
  app.addHook('onSend', async (request, _reply, payload) => {
    if (request.url.startsWith('/api/hosts/') && request.actorContext) {
      hostScope = requestUoaReadOf(request.actorContext)
    }
    return payload
  })
  registerTenantHostRoutes(app, { prisma, teamHostBaseDomain: 'nessie.test',
    requireActorContext: (request: { actorContext?: unknown }) => request.actorContext,
    requireUserActor: () => true,
  } as never, upstream, upstream)
  app.get('/api/organization/current', { config: { sessionAuthority: 'organization', reuseUoaRead: true } },
    async (request) => {
      assert.ok(request.actorContext)
      assert.deepEqual(request.actorContext.tenant, { organizationId: id })
      assert.equal((await consumeActorHumanAuthority(prisma, request.actorContext)).status, 'expired')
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
    }, upstream)
    return { kind: result.kind, scoped: Boolean(escaped) }
  }
  app.get('/api/proof', { config: { reuseUoaRead: true } }, handle)
  app.post('/api/proof', { config: { reuseUoaRead: true } }, handle)
  app.get('/api/unscoped', handle)
  app.get('/api/context-me', { config: { public: true, reuseUoaRead: true } }, async (request, reply) =>
    (await admit(request, reply))?.readMe())
  app.get('/api/consume-context', { config: { reuseUoaRead: true } }, async request => {
    const decision = await prisma.$transaction(tx => consumeActorHumanAuthority(tx, request.actorContext!))
    assert.equal(decision.status, 'allowed')
    return { role: decision.status === 'allowed' && decision.entitlements.kind === 'uoa'
      ? decision.entitlements.organizationRole : null }
  })
  const headers = { authorization: `Bearer ${token}` }
  const read = await app.inject({ url: '/api/proof', headers })
  assert.equal(read.statusCode, 200, read.body)
  assert.deepEqual(read.json(), { kind: 'uoa', scoped: true })
  assert.equal(assuranceCalls, 1, 'HTTP admission separately validates original assurance')
  assert.equal(calls, 1, 'one admission org read; the reviewed handler reuses that exact answer')
  assert.match(String(read.headers['server-timing']), /^admission;dur=\d+\.\d, uoa;dur=\d+\.\d;desc="2"$/)
  assert.ok(escaped)
  assert.throws(() => readUoaOrgMe(settings, identity, transport, escaped), UoaOrgMeRequestScopeError)
  const repeated = await app.inject({ url: '/api/proof', headers })
  assert.equal(repeated.statusCode, 200, repeated.body)
  assert.deepEqual({ calls, assuranceCalls }, { calls: 1, assuranceCalls: 1 },
    'a second request inside the recheck window asks UOA nothing')
  assert.match(String(repeated.headers['server-timing']), /uoa;dur=0\.0;desc="0"$/)
  expireVerdict()
  assert.equal((await app.inject({ url: '/api/proof', headers })).statusCode, 200)
  assert.deepEqual({ calls, assuranceCalls }, { calls: 2, assuranceCalls: 2 },
    'after the deadline the next request validates assurance and reads membership again')
  const write = await app.inject({ method: 'POST', url: '/api/proof', headers })
  assert.deepEqual(write.json(), { kind: 'uoa', scoped: false })
  assert.equal(assuranceCalls, 2, 'a write inside the window is admitted by the same bounded verdict')
  assert.equal(calls, 3, 'write requests retain their own fresh downstream checks')
  const upgraded = await app.inject({ url: '/api/proof', headers: { ...headers, upgrade: 'websocket' } })
  assert.deepEqual(upgraded.json(), { kind: 'uoa', scoped: false })
  assert.equal(calls, 4, 'upgraded requests never retain admission authority')
  const unscoped = await app.inject({ url: '/api/unscoped', headers })
  assert.deepEqual(unscoped.json(), { kind: 'uoa', scoped: false })
  assert.equal(calls, 5, 'unreviewed streaming/other GETs never receive reusable authority')
  const beforeRemoval = resourceReads
  teamMember = false
  const stillWindowed = await app.inject({ url: '/api/proof', headers })
  assert.equal(stillWindowed.statusCode, 200, 'a UOA-side team removal takes effect at the verdict deadline')
  assert.equal(calls, 5)
  expireVerdict()
  const removed = await app.inject({ url: '/api/proof', headers })
  assert.equal(removed.statusCode, 403, removed.body)
  assert.equal(calls, 6, 'an org proof and stale team role never replace live selected-team membership')
  await prisma.team.update({ where: { id }, data: { organizationWide: true } })
  const orgWide = await app.inject({ url: '/api/proof', headers })
  assert.equal(orgWide.statusCode, 403, orgWide.body)
  assert.equal(orgWide.json().error.code, 'UOA_ACCESS_REVOKED')
  assert.equal(resourceReads, beforeRemoval + 1, 'neither local flag nor stale roles reach resource reads')
  assert.equal(calls, 7, 'a refusal is never retained, and a local organisation-wide flag grants nothing')
  await prisma.team.update({ where: { id }, data: { organizationWide: false } })
  teamMember = true
  const restored = await app.inject({ url: '/api/proof', headers })
  assert.equal(restored.statusCode, 200, restored.body)
  assert.equal(calls, 8, 'restored membership is checked on the next request after a refusal')
  revoked = true
  expireVerdict()
  const next = await app.inject({ url: '/api/proof', headers })
  assert.equal(next.statusCode, 403)
  assert.equal(calls, 9)
  revoked = false
  role = 'member'
  const currentMe = await app.inject({ url: '/api/context-me', headers })
  assert.equal(currentMe.statusCode, 200, currentMe.body)
  assert.deepEqual(currentMe.json().user.roleIds, ['member'], 'Me never falls back to signed owner roles')
  assert.equal(calls, 10, 'Me reads its directory and profile from the admission answer')
  const consumer = await app.inject({ url: '/api/consume-context', headers })
  assert.deepEqual(consumer.json(), { role: 'member' }, 'the actual under-lock receipt also reflects demotion')
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id } })).displayName, null)
  assert.equal(await prisma.organizationMember.count({ where: { organizationId: id } }), 0)
  assert.equal(await prisma.teamMember.count({ where: { teamId: id } }), 0)
  const variant = async (changes: Partial<Parameters<typeof issueSessionToken>[0]>) => {
    const signed = await issueSessionToken({ sub: id, org: id, proj: id, team: id, roles: ['owner'],
      providerId: 'uoa', providerType: 'uoa', tv: 0, uoaIdentity: identity, ...changes }, secret, 60, sid)
    return app.inject({ url: '/api/proof', headers: { authorization: `Bearer ${signed.token}` } })
  }
  for (const changes of [
    { uoaIdentity: { ...identity, subject: 'another-subject' } },
    { uoaIdentity: { ...identity, teamId: 'another-team' } },
    { uoaIdentity: { ...identity, tokenVersion: 2 } },
    { uoaIdentity: { ...identity, assuranceCredentialId: randomUUID() } },
    { team: randomUUID() },
  ]) assert.equal((await variant(changes)).statusCode, 403, 'another proof, epoch or team cannot be adopted')
  const expiredId = randomUUID(); extraProofIds.push(expiredId)
  const currentProof = await prisma.uoaAssuranceCredential.findUniqueOrThrow({
    where: { id: identity.assuranceCredentialId },
  })
  await prisma.uoaAssuranceCredential.create({ data: { ...currentProof, id: expiredId,
    expiresAt: new Date(Date.now() - 1000) } })
  assert.equal((await variant({ uoaIdentity: { ...identity, assuranceCredentialId: expiredId } })).statusCode, 403)
  unavailable = true
  assert.equal((await app.inject({ url: '/api/proof', headers })).statusCode, 200, 'the open window needs no UOA')
  expireVerdict()
  assert.equal((await app.inject({ url: '/api/proof', headers })).statusCode, 503,
    'an outage after the deadline never reuses the earlier allow')
  unavailable = false
  teamMember = false
  const organizationRead = await app.inject({ url: '/api/organization/current', headers })
  assert.equal(organizationRead.statusCode, 200, organizationRead.body)
  const me = await app.inject({ url: '/api/auth/me', headers })
  assert.equal(me.statusCode, 401, me.body)
  assert.equal(me.json().error.code, 'REFRESH_REAUTH_REQUIRED')
  assert.equal(me.json().data, undefined, 'a refused selected context cannot activate saved content through Me')
  assert.equal(resourceReads, beforeRemoval + 3, 'recovery reads do not execute resource handlers')
  teamMember = true
  const conversations = await app.inject({ url: `/api/agents/${agent.id}/conversation-summaries`, headers })
  assert.equal(conversations.statusCode, 200, conversations.body)
  assert.deepEqual(conversations.json().data, [])
  const beforeOrganizationMe = { calls, assuranceCalls }
  const organizationMe = await app.inject({ url: '/api/auth/me', headers })
  assert.equal(organizationMe.statusCode, 200, organizationMe.body)
  assert.deepEqual({ calls, assuranceCalls }, beforeOrganizationMe,
    'an admitted selected team answers organisation-purpose Me from the same window')
  for (const url of [
    '/api/hosts/team?host=acme.nessie.test&team=design',
    '/api/hosts/team?host=design.acme.nessie.test',
    '/api/hosts/team?host=acme.nessie.test',
    `/api/hosts/address?teamId=${identity.teamId}`,
    `/api/hosts/address?teamId=${identity.teamId}&shape=path`,
  ]) {
    const before = { calls, assuranceCalls }
    hostScope = undefined
    const response = await app.inject({ url, headers })
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual({ calls, assuranceCalls }, before, `${url}: the window's verdict and answer serve the host route`)
    if (url.startsWith('/api/hosts/team')) {
      assert.deepEqual(response.json().data.team, {
        externalOrgId: identity.organizationId, externalTeamId: identity.teamId,
      })
    } else assert.equal(response.json().data.url, `https://acme.nessie.test${url.includes('shape=path') ? '/design' : ''}`)
    assert.ok(hostScope)
    assert.throws(() => readUoaOrgMe(settings, identity, upstream, hostScope), UoaOrgMeRequestScopeError,
      'the actual host route scope retires at response completion')
  }
  const beforeHostRevocation = { calls, addressReads }
  revoked = true
  expireVerdict()
  const refusedHost = await app.inject({ url: '/api/hosts/team?host=acme.nessie.test&team=design', headers })
  assert.equal(refusedHost.statusCode, 403, refusedHost.body)
  assert.equal(calls, beforeHostRevocation.calls + 1, 'the first host request after the deadline rechecks UOA')
  assert.equal(addressReads, beforeHostRevocation.addressReads, 'revocation prevents even address resolution')
  revoked = false
  const recoveredHost = await app.inject({ url: '/api/hosts/team?host=acme.nessie.test&team=design', headers })
  assert.equal(recoveredHost.statusCode, 200, recoveredHost.body)
  assert.equal(calls, beforeHostRevocation.calls + 2, 'a later recovery starts fresh and its handler reuses it')
  // Local revocation never waits for the window: each of these refuses a request the verdict would admit.
  const beforeLocal = { calls, assuranceCalls }
  sessionRevoked = true
  assert.equal((await app.inject({ url: '/api/proof', headers })).statusCode, 401, 'a revoked session refuses at once')
  sessionRevoked = false
  await prisma.user.update({ where: { id }, data: { tokenVersion: 1 } })
  const bumped = await app.inject({ url: '/api/proof', headers })
  assert.equal(bumped.statusCode, 401, bumped.body)
  assert.equal(bumped.json().error.code, 'TOKEN_REVOKED', 'a token-version bump refuses inside the window')
  await prisma.user.update({ where: { id }, data: { tokenVersion: 0 } })
  assert.equal((await app.inject({ url: '/api/proof', headers })).statusCode, 200)
  await prisma.uoaAssuranceCredential.update({ where: { id: identity.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  assert.equal((await app.inject({ url: '/api/proof', headers })).statusCode, 403,
    'revoked assurance custody refuses inside the window')
  assert.deepEqual({ calls, assuranceCalls }, beforeLocal, 'none of the local refusals needed UOA')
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
