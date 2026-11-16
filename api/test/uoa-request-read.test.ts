import { registerRequestTiming } from '../src/lib/request-timing.js'
import { registerBillingAccessHook } from '../src/lib/billing-access-hook.js'
import assert from 'node:assert/strict'
import { createPrivateKey, generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify, { type InjectOptions } from 'fastify'
import { loadConfig } from '@nessie/config'
import { createUoaHumanAdmission, createUoaAssuranceResolver, createUoaOrgMeRequestScope, readUoaOrgMe,
  resolveLiveEntitlements, invalidateUoaLiveCaches, UoaOrgMeRequestScopeError, consumeActorHumanAuthority,
  type PinnedFetch, type UoaOrgMeRequestScope } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { PrismaClient } from '@prisma/client'
import { issueSessionToken } from '../src/auth/session.js'
import { registerGlobalAuthHook } from '../src/lib/global-auth-hook.js'
import { buildMeResponse } from '../src/services/auth.js'
import { createRequestAdmission, getAuthorizationToken } from '../src/services/request-admission.js'
import { authorizeUoaRequest } from '../src/services/uoa-request-authorization.js'
import { attachRequestUoaRead, requestUoaReadOf, retireRequestUoaRead } from '../src/services/request-uoa-read.js'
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

databaseTest('reads rely on admission until recheck_by while writes, upgrades and local revocation do not', async (t) => {
  let now = Date.now()
  let calls = 0
  let assuranceCalls = 0
  let unavailable = false
  let role = 'owner'
  const extraProofIds: string[] = []
  let revoked = false
  let teamMember = true
  let addressReads = 0
  let sessionRevoked = false
  const transport = { resolveHost: async () => ['93.184.216.34'], fetchImpl: (async (url: URL) => {
    if (url.pathname === '/org/assurance/validate') {
      assuranceCalls += 1
      if (unavailable) return new Response('{}', { status: 503 })
      return new Response(JSON.stringify({ ok: true, active: true, assurance_id: 'request-proof', method: 'sso',
        policy_generation: 1, expires_at: new Date(now + 600_000).toISOString(),
        recheck_by: new Date(now + 60_000).toISOString() }), { status: 200 })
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
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
  let sqlQueries = 0
  let releaseQueryBarrier: (() => void) | undefined
  prisma.$on('query', event => {
    if (event.query.includes('__fast_shell_query_barrier')) releaseQueryBarrier?.()
    else sqlQueries += 1
  })
  const drainQueryEvents = async () => {
    const observed = new Promise<void>(resolve => { releaseQueryBarrier = resolve })
    await prisma.$queryRaw`SELECT 1 AS "__fast_shell_query_barrier"`
    await observed
    releaseQueryBarrier = undefined
  }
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
  const humanAuthority = createUoaHumanAdmission(prisma, upstream, () => now)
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
  assuranceCalls = 0

  const token = (await issueSessionToken({ sub: id, org: id, proj: id, team: id, roles: ['owner'],
    providerId: 'uoa', providerType: 'uoa', tv: 0, uoaIdentity: identity }, secret, 600, sid)).token
  const config = loadConfig({ argv: [], env: { NESSIE_MODE: 'local' } })
  const admit = createRequestAdmission({ authSecret: secret, getAuthorizationToken,
    isSessionRevokedById: async () => sessionRevoked, prisma, humanAuthority,
    authorizeUoaRequest: (org, session, scope) => authorizeUoaRequest(org, session, { ...scope, ...upstream }),
  })
  const app = Fastify()
  registerRequestTiming(app, { allowedOrigins: new Set(), mode: 'local',
    teamHostBaseDomain: 'nessie.test', uoaBaseUrl: settings.authBaseUrl })
  t.after(() => app.close())
  registerGlobalAuthHook(app, { config, prisma, authenticateRequest: admit,
    rateLimiter: { guard: async () => ({ allowed: true }) } as never })
  let billingReads = 0
  registerBillingAccessHook(app, prisma, { clock: () => now, readAccess: async () => {
    billingReads += 1
    return { generated_at: new Date(now).toISOString(), access: { allowed: true, deadline: null } } as never
  } })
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
  app.get('/api/organization/current', { config: { sessionAuthority: 'organization' } }, async (request) => {
    assert.ok(request.actorContext)
    assert.deepEqual(request.actorContext.tenant, { organizationId: id })
    assert.equal((await consumeActorHumanAuthority(prisma, request.actorContext)).status, 'expired')
    assert.equal(requestUoaReadOf(request.actorContext), undefined)
    assert.throws(() => attachRequestUoaRead(request.actorContext!, createUoaOrgMeRequestScope()),
      UoaOrgMeRequestScopeError)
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
  app.get('/api/proof', handle)
  app.post('/api/proof', handle)
  // Reads nothing from UOA itself, so its counts are admission's alone.
  app.route({ method: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], url: '/api/plain', handler: async () => ({ ok: true }) })
  app.get('/api/context-me', { config: { public: true } }, async (request, reply) => {
    const state = await admit(request, reply)
    return state && buildMeResponse(prisma, state.user, state.claims, config, {
      ...upstream, uoaReadScope: requestUoaReadOf(state.actorContext), admittedActor: state.actorContext })
  })
  app.get('/api/consume-context', async request => {
    const decision = await prisma.$transaction(tx => consumeActorHumanAuthority(tx, request.actorContext!))
    assert.equal(decision.status, 'allowed')
    return { role: decision.status === 'allowed' && decision.entitlements.kind === 'uoa'
      ? decision.entitlements.organizationRole : null }
  })
  now = Date.now()
  const headers = { authorization: `Bearer ${token}` }
  const counted = async (expected: { calls: number; assurance: number; status?: number }, message: string,
    request: InjectOptions) => {
    const before = { calls, assuranceCalls }
    const response = await app.inject(request)
    assert.equal(response.statusCode, expected.status ?? 200, `${message}: ${response.body}`)
    assert.equal(calls - before.calls, expected.calls, `${message}: /org/me reads`)
    assert.equal(assuranceCalls - before.assuranceCalls, expected.assurance, `${message}: assurance validations`)
    return response
  }

  const read = await counted({ calls: 1, assurance: 1 },
    'a cold read asks both questions once and its handler shares the one /org/me', { url: '/api/proof', headers })
  assert.deepEqual(read.json(), { kind: 'uoa', scoped: true })
  assert.ok(escaped)
  assert.throws(() => readUoaOrgMe(settings, identity, transport, escaped), UoaOrgMeRequestScopeError)
  await app.listen({ host: '127.0.0.1', port: 5611 })
  const listening = await fetch('http://127.0.0.1:5611/api/plain', { headers })
  assert.equal(listening.status, 200)
  assert.deepEqual(await listening.json(), { ok: true })
  // Exercise real HTTP admission and the existing Me, tenant host and agent-conversation operations together.
  invalidateUoaLiveCaches(identity.organizationId)
  calls = 0; assuranceCalls = 0; billingReads = 0
  const shellRoutes = ['/api/proof', '/api/context-me', '/api/plain',
    '/api/hosts/team?host=acme.nessie.test&team=design', `/api/agents/${agent.id}/conversation-summaries`]
  let sharedWaitResponses = 0
  let missingTimingHeaders = 0
  const burst = async () => {
    const responses = await Promise.all(Array.from({ length: 25 }, (_, index) =>
      fetch(`http://127.0.0.1:5611${shellRoutes[index % shellRoutes.length]}`, { headers })))
    for (const response of responses) {
      assert.equal(response.status, 200, await response.text())
      const timing = response.headers.get('server-timing') ?? ''
      if (!timing.includes('uoa_wait;dur=')) missingTimingHeaders += 1
      if (Number(timing.match(/uoa_wait;dur=[^,]+;desc="(\d+) waits?"/)?.[1] ?? 0) > 0) sharedWaitResponses += 1
    }
  }
  await burst()
  const coldBurst = { me: calls, validate: assuranceCalls, billing: billingReads }
  await burst()
  const warmBurst = { me: calls - coldBurst.me, validate: assuranceCalls - coldBurst.validate,
    billing: billingReads - coldBurst.billing }
  console.info('selected-team shell burst', { cold: coldBurst, warm: warmBurst, sharedWaitResponses })
  await drainQueryEvents()
  sqlQueries = 0
  assert.equal((await app.inject({ url: '/api/plain', headers })).statusCode, 200)
  await drainQueryEvents()
  console.info('warm admission SQL queries', sqlQueries)
  assert.ok(sqlQueries <= 3, `warm admission ran ${sqlQueries} SQL queries`)
  assert.deepEqual(coldBurst, { me: 1, validate: 1, billing: 1 })
  assert.deepEqual(warmBurst, { me: 0, validate: 0, billing: 0 })
  assert.equal(missingTimingHeaders, 0, 'every response exposes shared waits in Server-Timing')
  assert.ok(sharedWaitResponses > 0, 'joining requests expose their wait in Server-Timing')
  await counted({ calls: 0, assurance: 0 }, 'a read inside recheck_by makes no UOA call', { url: '/api/plain', headers })
  const warm = await counted({ calls: 0, assurance: 0 }, 'a handler reuses the held admission answer',
    { url: '/api/proof', headers })
  assert.deepEqual(warm.json(), { kind: 'uoa', scoped: true })
  const write = await counted({ calls: 2, assurance: 1 }, 'a write is admitted freshly and gets no scope',
    { method: 'POST', url: '/api/proof', headers })
  assert.deepEqual(write.json(), { kind: 'uoa', scoped: false })
  for (const method of ['PUT', 'PATCH', 'DELETE'] as const) {
    await counted({ calls: 1, assurance: 1 }, `${method} is admitted freshly`, { method, url: '/api/plain', headers })
  }
  const upgraded = await counted({ calls: 2, assurance: 1 }, 'an upgrade is admitted freshly and gets no scope',
    { url: '/api/proof', headers: { ...headers, upgrade: 'websocket' } })
  assert.deepEqual(upgraded.json(), { kind: 'uoa', scoped: false })
  now += 60_001
  await counted({ calls: 1, assurance: 1 }, 'a read after recheck_by asks UOA', { url: '/api/plain', headers })
  await counted({ calls: 0, assurance: 0 }, 'the renewed answer is held again', { url: '/api/plain', headers })
  invalidateUoaLiveCaches(identity.organizationId)
  await counted({ calls: 1, assurance: 1 }, 'a revocation signal ends the window', { url: '/api/plain', headers })

  sessionRevoked = true
  assert.equal((await counted({ calls: 0, assurance: 0, status: 401 }, 'a revoked session refuses inside the window',
    { url: '/api/plain', headers })).json().error.code, 'TOKEN_REVOKED')
  sessionRevoked = false
  await prisma.user.update({ where: { id }, data: { tokenVersion: { increment: 1 } } })
  assert.equal((await counted({ calls: 0, assurance: 0, status: 401 }, 'a token-version bump refuses inside the window',
    { url: '/api/plain', headers })).json().error.code, 'TOKEN_REVOKED')
  await prisma.user.update({ where: { id }, data: { tokenVersion: 0 } })

  const beforeRemoval = resourceReads
  teamMember = false
  await counted({ calls: 0, assurance: 0 }, 'a removed member keeps reading until recheck_by', { url: '/api/plain', headers })
  await counted({ calls: 1, assurance: 1, status: 403 }, 'a write observes the removal', { method: 'POST', url: '/api/plain', headers })
  await counted({ calls: 1, assurance: 1, status: 403 }, 'a fresh refusal is never held as an allow',
    { url: '/api/proof', headers })
  await prisma.team.update({ where: { id }, data: { organizationWide: true } })
  const orgWide = await counted({ calls: 1, assurance: 1, status: 403 },
    'a local organisation-wide flag never replaces actual UOA team membership', { url: '/api/proof', headers })
  assert.equal(orgWide.json().error.code, 'UOA_ACCESS_REVOKED')
  assert.equal(resourceReads, beforeRemoval, 'neither local flag nor stale roles reach resource reads')
  await prisma.team.update({ where: { id }, data: { organizationWide: false } })
  teamMember = true
  await counted({ calls: 1, assurance: 1 }, 'restored membership is admitted on the next read', { url: '/api/proof', headers })
  revoked = true
  invalidateUoaLiveCaches(identity.organizationId)
  await counted({ calls: 1, assurance: 1, status: 403 }, 'a signalled UOA revocation refuses the next read',
    { url: '/api/proof', headers })
  revoked = false
  role = 'member'
  await counted({ calls: 1, assurance: 1 }, 'recovery asks again', { url: '/api/plain', headers })
  invalidateUoaLiveCaches(identity.organizationId)
  role = 'owner'
  await counted({ calls: 1, assurance: 1 }, 'an owner is admitted', { url: '/api/plain', headers })
  role = 'member'
  const heldRole = await app.inject({ url: '/api/consume-context', headers })
  assert.deepEqual(heldRole.json(), { role: 'owner' }, 'a read inside the window may still see the held role')
  await counted({ calls: 1, assurance: 1 }, 'a write observes the demotion', { method: 'POST', url: '/api/plain', headers })
  const consumer = await app.inject({ url: '/api/consume-context', headers })
  assert.deepEqual(consumer.json(), { role: 'member' }, 'the fresh decision replaces the held role for later reads')
  const currentMe = await counted({ calls: 0, assurance: 0 }, 'Me shares the admission answer',
    { url: '/api/context-me', headers })
  assert.deepEqual(currentMe.json().user.roleIds, ['member'], 'Me never falls back to signed owner roles')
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
  ]) assert.equal((await variant(changes)).statusCode, 403, 'another proof, epoch or team cannot borrow a held decision')
  const expiredId = randomUUID(); extraProofIds.push(expiredId)
  const currentProof = await prisma.uoaAssuranceCredential.findUniqueOrThrow({
    where: { id: identity.assuranceCredentialId },
  })
  await prisma.uoaAssuranceCredential.create({ data: { ...currentProof, id: expiredId,
    expiresAt: new Date(Date.now() - 1000) } })
  assert.equal((await variant({ uoaIdentity: { ...identity, assuranceCredentialId: expiredId } })).statusCode, 403)
  unavailable = true
  assert.equal((await app.inject({ method: 'POST', url: '/api/plain', headers })).statusCode, 503)
  assert.equal((await app.inject({ url: '/api/plain', headers })).statusCode, 503,
    'an outage after a fresh read leaves nothing held to reuse')
  unavailable = false
  teamMember = false
  const organizationRead = await app.inject({ url: '/api/organization/current', headers })
  assert.equal(organizationRead.statusCode, 200, organizationRead.body)
  const resourceBeforeRecovery = resourceReads
  const me = await app.inject({ url: '/api/auth/me', headers })
  assert.equal(me.statusCode, 401, me.body)
  assert.equal(me.json().error.code, 'REFRESH_REAUTH_REQUIRED')
  assert.equal(me.json().data, undefined, 'a refused selected context cannot activate saved content through Me')
  assert.equal(resourceReads, resourceBeforeRecovery, 'recovery reads do not execute resource handlers')
  teamMember = true
  const conversations = await counted({ calls: 1, assurance: 1 }, 'the conversation reader shares admission\'s /org/me',
    { url: `/api/agents/${agent.id}/conversation-summaries`, headers })
  assert.deepEqual(conversations.json().data, [])
  for (const url of [
    '/api/hosts/team?host=acme.nessie.test&team=design',
    '/api/hosts/team?host=design.acme.nessie.test',
    '/api/hosts/team?host=acme.nessie.test',
    `/api/hosts/address?teamId=${identity.teamId}`,
    `/api/hosts/address?teamId=${identity.teamId}&shape=path`,
  ]) {
    hostScope = undefined
    // A path-shaped address needs no directory, so its request reads nothing from /org/me.
    const response = await counted({ calls: 0, assurance: 0 },
      `${url}: a held admission plus at most one request read; no duplicate hydration/directory read`, { url, headers })
    if (url.startsWith('/api/hosts/team')) {
      assert.deepEqual(response.json().data.team, {
        externalOrgId: identity.organizationId, externalTeamId: identity.teamId,
      })
    } else assert.equal(response.json().data.url, `https://acme.nessie.test${url.includes('shape=path') ? '/design' : ''}`)
    assert.ok(hostScope)
    assert.throws(() => readUoaOrgMe(settings, identity, upstream, hostScope), UoaOrgMeRequestScopeError,
      'the actual host route scope retires at response completion')
  }
  const beforeHostRevocation = addressReads
  revoked = true
  invalidateUoaLiveCaches(identity.organizationId)
  await counted({ calls: 1, assurance: 1, status: 403 }, 'a signalled revocation refuses the next host request',
    { url: '/api/hosts/team?host=acme.nessie.test&team=design', headers })
  assert.equal(addressReads, beforeHostRevocation, 'revocation prevents even address resolution')
  revoked = false
  await counted({ calls: 1, assurance: 1 }, 'a later recovery starts fresh and shares its one /org/me',
    { url: '/api/hosts/team?host=acme.nessie.test&team=design', headers })
  await prisma.uoaAssuranceCredential.update({ where: { id: identity.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  await counted({ calls: 0, assurance: 0, status: 403 }, 'revoked local custody refuses inside the window',
    { url: '/api/plain', headers })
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
    const scope = createUoaOrgMeRequestScope()
    attachRequestUoaRead(actor, scope)
    assert.equal(requestUoaReadOf(actor), scope)
    assert.equal(requestUoaReadOf(AuthorizedActionContextSchema.parse(actor)), undefined, 'clones do not inherit request authority')
    mutate(actor)
    assert.throws(() => requestUoaReadOf(actor), UoaOrgMeRequestScopeError)
    retireRequestUoaRead(actor)
    assert.equal(requestUoaReadOf(actor), undefined)
  }
})
