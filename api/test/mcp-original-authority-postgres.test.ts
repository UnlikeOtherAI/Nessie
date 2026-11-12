import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { announceDeepCrmToolsSynced, canAccessInstanceScope, completeOAuth, createPgOAuthStateStore,
  createPgSecretStore, createPgSecretResolver, recordOAuthProviderFailure, resolveMcpUserAccess, startOAuth, type ManagerFactory } from '@nessie/mcp-manage'
import { createUoaAssuranceFixture } from './fixtures/uoa-assurance-fixture.js'
import { bindOutboundOAuth, bindingDigest } from '../src/services/outbound-oauth-binding.js'
import { registerBoundOAuthCallback } from '../src/routes/outbound-oauth-callback.js'
import { createApiResponse } from '../src/lib/api.js'
import { getAppConnectionRequestPresenter } from '../src/services/app-connection-request-presenter.js'

import { captureOAuthAuthority, prepareOAuthAuthority } from '../../packages/mcp-manage/src/mcp-oauth-authority.js'
import { createOAuthCallbackWriter } from '../../packages/mcp-manage/src/mcp-oauth-callback-write.js'
import type { McpClientManager, McpConnectionId } from '@nessie/mcp-client'

const offlineProbe: ManagerFactory = () => ({ open: async () => 'fixture' as McpConnectionId,
  listTools: async () => [], close: async () => undefined, closeAll: async () => undefined,
}) as unknown as McpClientManager

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const withAuthority = async (run: (fixture: Awaited<ReturnType<typeof seed>>) => Promise<void>) => {
  const fixture = await seed()
  try { await run(fixture) } finally { await fixture.close() }
}
const seed = async () => {
  const prisma = new PrismaClient()
  const id = randomUUID()
  const identity = { organizationId: randomUUID(), teamId: randomUUID(), subject: randomUUID(), tokenVersion: 4 }
  const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test', configUrl: 'https://nessie.test/config',
    clientSecret: 'isolated-fixture', kid: 'fixture', privateKeyPem: generateKeyPairSync('rsa', { modulusLength: 2048 })
      .privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() }
  const custody = await createUoaAssuranceFixture(identity, settings)
  let role = 'owner'
  let unavailable = false
  let forbidHttp = false
  let calls = 0
  const secondSubject = randomUUID()
  const respond = (url: URL) => {
    assert.equal(forbidHttp, false, 'no canonical HTTP may run inside the consuming transaction')
    calls += 1
    if (unavailable) return new Response('{}', { status: 503 })
    if (url.pathname === '/org/assurance/validate') return { ok: true, active: true, assurance_id: 'fixture',
      method: 'sso', policy_generation: 1, expires_at: new Date(Date.now() + 600_000).toISOString(),
      recheck_by: new Date(Date.now() + 60_000).toISOString() }
    if (url.pathname === '/org/me') return { org: { org_id: identity.organizationId, org_role: role,
      teams: [identity.teamId], team_roles: { [identity.teamId]: 'member' } } }
    assert.equal(url.pathname, `/org/organisations/${identity.organizationId}/teams/${identity.teamId}/members`)
    return { data: [{ subject: identity.subject, orgRole: role, teamRole: 'member', status: 'ACTIVE',
      identity: { displayName: null } }, { subject: secondSubject, orgRole: 'admin', teamRole: 'member',
      status: 'ACTIVE', identity: { displayName: null } }], meta: { hasMore: false } }
  }
  const originals = new Map([[custody.identity.assuranceCredentialId, custody]])
  const transports = new Map([[identity.tokenVersion, custody.depsFor(respond)]])
  const resolver: typeof custody.resolver = async source => {
    const original = originals.get(source.assuranceCredentialId!)
    assert.ok(original, 'only an explicitly issued fixture proof reaches this app resolver')
    return original.resolver(source)
  }
  const deps = { ...custody.depsFor(respond), assuranceResolver: resolver,
    fetchImpl: (async (url, init) => {
      const jwt = new Headers(init?.headers).get('x-uoa-subject-assertion')!
      const claims = JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString()) as { tv: number }
      const transport = transports.get(claims.tv)
      assert.ok(transport, 'fixture routing never changes the signed source')
      return transport.fetchImpl(url, init)
    }) as ReturnType<typeof custody.depsFor>['fetchImpl'] }
  await prisma.organization.create({ data: { id, externalOrgId: identity.organizationId } })
  await prisma.project.create({ data: { id, organizationId: id, name: 'Product project' } })
  await prisma.team.create({ data: { id, projectId: id, externalOrgId: identity.organizationId,
    externalTeamId: identity.teamId } })
  await prisma.user.create({ data: { id, uoaSub: identity.subject } })
  const catalog = await prisma.mcpCatalogEntry.create({ data: { organizationId: id, name: `original-${id}`,
    label: 'Fixture app', description: '', protocol: 'http', authMethod: 'oauth2', status: 'published',
    createdBy: id, authConfig: { method: 'oauth2', authorizationUrl: 'https://provider.test/authorize',
      tokenUrl: 'https://provider.test/token', clientId: 'fixture-client', resourceIndicator: false },
    defaultTransportConfig: { transport: 'http', url: 'https://93.184.216.34/mcp' } } })
  const instance = await prisma.mcpServerInstance.create({ data: { organizationId: id,
    catalogEntryId: catalog.id, scopeType: 'team', scopeId: id, installedBy: id } })
  const admission = createUoaHumanAdmission(prisma, deps)
  const original = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: id, roles: ['owner'] },
    tenant: { organizationId: id, projectId: id, teamId: id }, actionContext: { requestId: randomUUID(),
      uoaIdentity: custody.identity } })
  const prepare = async () => {
    const result = await prepareActorHumanAuthority(admission, original, { fresh: true })
    assert.equal(result.decision.status, 'allowed')
    assert.ok(result.actorContext)
    return result.actorContext
  }
  return { prisma, id, identity, settings, custody, admission, original, prepare, instance, deps, secondSubject,
    issueSuccessor: async () => {
      const successor = await createUoaAssuranceFixture(
        { ...identity, tokenVersion: identity.tokenVersion + 1 }, settings)
      originals.set(successor.identity.assuranceCredentialId, successor)
      transports.set(successor.identity.tokenVersion!, successor.depsFor(respond))
      return successor.identity
    },
    setRole: (next: string) => { role = next }, setUnavailable: (value: boolean) => { unavailable = value },
    setForbidHttp: (value: boolean) => { forbidHttp = value }, calls: () => calls,
    close: async () => {
      await prisma.mcpOAuthState.deleteMany({ where: { payload: { path: ['organizationId'], equals: id } } })
      await prisma.organization.deleteMany({ where: { id } })
      await prisma.mcpOAuthSecret.deleteMany({ where: { ref: { startsWith: `secret_oauth_${id}_` } } })
      await prisma.user.deleteMany({ where: { OR: [{ id }, { uoaSub: secondSubject }] } })
      for (const original of [...originals.values()].reverse()) await original.close()
      await prisma.$disconnect()
    } }
}

databaseTest('browser completion retains real original assurance through renewal and refuses a healthy later login', async () => {
  await withAuthority(async f => {
    const app = Fastify()
    let activeActor = await f.prepare()
    const deps = { prisma: f.prisma, humanAuthority: f.admission, config: { mode: 'local' },
      encryptionKeyRing: 'isolated-browser-callback-key', requireActorContext: () => activeActor }
    const path = '/api/mcp/oauth/callback'
    const state = randomUUID()
    let exchanges = 0
    app.post('/start', async (request, reply) => {
      await bindOutboundOAuth(deps, request, reply, activeActor, state, path)
      return { state }
    })
    registerBoundOAuthCallback(app, path, deps, async () => {
      exchanges += 1
      return createApiResponse({ completed: true })
    })
    const cookies = (value: unknown) => (Array.isArray(value) ? value : [value])
      .map(item => String(item).split(';')[0]).join('; ')
    try {
      const start = await app.inject({ method: 'POST', url: '/start' })
      assert.equal(start.statusCode, 200, start.body)
      const initialCookie = cookies(start.headers['set-cookie'])
      const staged = await app.inject({ method: 'GET', url: path + '?state=' + state + '&code=provider-code',
        headers: { cookie: initialCookie } })
      assert.equal(staged.statusCode, 200, staged.body)
      assert.equal(exchanges, 0)
      const headers = { cookie: initialCookie + '; ' + cookies(staged.headers['set-cookie']) }
      const complete = () => app.inject({ method: 'POST', url: path + '/complete', payload: { state }, headers })
      const successor = await prepareActorHumanAuthority(f.admission, { ...f.original,
        actionContext: { requestId: randomUUID(), uoaIdentity: await f.issueSuccessor() } }, { fresh: true })
      assert.equal(successor.decision.status, 'allowed')
      activeActor = successor.actorContext!
      assert.equal((await complete()).statusCode, 400)
      assert.equal(exchanges, 0, 'a valid later login never substitutes for original custody')
      const renewed = await prepareActorHumanAuthority(f.admission, { ...f.original,
        actionContext: { ...f.original.actionContext, requestId: randomUUID() } }, { fresh: true })
      assert.equal(renewed.decision.status, 'allowed')
      activeActor = renewed.actorContext!
      assert.equal((await complete()).statusCode, 200)
      assert.equal(exchanges, 1)
      const saved = await f.prisma.outboundOAuthBinding.findUniqueOrThrow({ where: { id: bindingDigest(state) } })
      assert.deepEqual(AuthorizedActionContextSchema.parse(saved.authorizationOrigin).actionContext.uoaIdentity,
        f.custody.identity)
      assert.equal((await complete()).statusCode, 400)
      assert.equal(exchanges, 1)
    } finally {
      await app.close()
      await f.prisma.outboundOAuthBinding.deleteMany({ where: { organizationId: f.id } })
    }
  })
})

databaseTest('chat cards consume original UOA authority without local membership copies', async () => {
  await withAuthority(async f => {
    const channel = await f.prisma.channel.create({ data: { organizationId: f.id, projectId: f.id,
      teamId: f.id, slug: randomUUID(), label: 'Setup', members: { create: { userId: f.id } } } })
    const thread = await f.prisma.thread.create({ data: { channelId: channel.id } })
    const agent = await f.prisma.agent.create({ data: { organizationId: f.id, name: 'Assistant',
      agentKind: 'shared', bindings: { create: { channelId: channel.id } } } })
    const run = await f.prisma.run.create({ data: { agentId: agent.id, threadId: thread.id, status: 'running' } })
    const message = await f.prisma.message.create({ data: { threadId: thread.id, agentId: agent.id,
      role: 'assistant', content: 'Connect the fixture app.' } })
    const request = await f.prisma.agentAppConnectionRequest.create({ data: {
      organizationId: f.id, requestedByUserId: f.id, threadId: thread.id, agentId: agent.id,
      originRunId: run.id, messageId: message.id, mcpInstanceId: f.instance.id,
      selectedCatalogEntryId: f.instance.catalogEntryId, candidateCatalogEntryIds: [f.instance.catalogEntryId],
      scopeType: 'team', scopeId: f.id, expiresAt: new Date(Date.now() + 60_000), offerCooldownUntil: new Date(),
      resumeState: { actorContext: JSON.parse(JSON.stringify(f.original)) },
      consentSnapshot: { agent: { id: agent.id, name: agent.name },
        scope: { label: 'Team', scopeType: 'team', scopeId: f.id },
        candidates: [{ catalogEntryId: f.instance.catalogEntryId, displayName: 'Fixture app', authMethod: 'oauth2',
          capabilityCount: 0, iconUrl: null, shortDescription: '', trustLevel: 'unknown' }] },
    } })
    assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.id } }), 0)
    assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.id } }), 0)
    const actor = await f.prepare()
    assert.equal((await getAppConnectionRequestPresenter(f.prisma, actor, request.id))?.action, 'reconnect')
    await assert.rejects(getAppConnectionRequestPresenter(f.prisma,
      AuthorizedActionContextSchema.parse(JSON.parse(JSON.stringify(actor))), request.id),
    error => (error as { authorityStatus?: string }).authorityStatus === 'unavailable')
    const successor = await prepareActorHumanAuthority(f.admission, { ...f.original,
      actionContext: { ...f.original.actionContext, uoaIdentity: await f.issueSuccessor() } }, { fresh: true })
    assert.equal(successor.decision.status, 'allowed')
    assert.equal(await getAppConnectionRequestPresenter(f.prisma, successor.actorContext!, request.id), null)
    await f.prisma.channelMember.deleteMany({ where: { channelId: channel.id, userId: f.id } })
    assert.equal(await getAppConnectionRequestPresenter(f.prisma, actor, request.id), null)
    await f.prisma.channelMember.create({ data: { channelId: channel.id, userId: f.id } })
    assert.ok(await getAppConnectionRequestPresenter(f.prisma, actor, request.id))
    await f.prisma.uoaAssuranceCredential.update({ where: { id: f.custody.identity.assuranceCredentialId },
      data: { revokedAt: new Date() } })
    assert.equal(await getAppConnectionRequestPresenter(f.prisma, actor, request.id), null)
    assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.id } }), 0)
    assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.id } }), 0)
  })
})

databaseTest('MCP canonical access uses the original carried proof with zero membership/profile copies', async () => {
  await withAuthority(async f => {
    const actor = await f.prepare()
    const access = await f.prisma.$transaction(async tx => {
      f.setForbidHttp(true)
      try { return await resolveMcpUserAccess(tx as unknown as PrismaClient, f.id, f.id, f.id, 'owner', actor) }
      finally { f.setForbidHttp(false) }
    })
    assert.deepEqual(access.teamIds, [f.id])
    assert.equal(canAccessInstanceScope(access, f.id, 'team', f.id), true)
    assert.equal(canAccessInstanceScope(access, f.id, 'team', randomUUID()), false)
    assert.equal((await resolveMcpUserAccess(f.prisma, f.id, f.id, f.id, 'owner')).organizationAuthorized, false)
    assert.equal((await resolveMcpUserAccess(f.prisma, f.id, f.id, randomUUID(), 'owner', actor)).organizationAuthorized, false)
    const channel = await f.prisma.channel.create({ data: { organizationId: f.id, teamId: f.id,
      projectId: f.id, slug: 'fixture', label: 'Fixture', visibility: 'private' } })
    f.setRole('member')
    const demoted = await resolveMcpUserAccess(f.prisma, f.id, f.id, f.id, 'owner', await f.prepare())
    assert.equal(demoted.role, 'member')
    assert.equal(canAccessInstanceScope(demoted, f.id, 'channel', channel.id), false)
    await f.prisma.uoaAssuranceCredential.update({ where: { id: f.custody.identity.assuranceCredentialId },
      data: { revokedAt: new Date() } })
    assert.equal((await resolveMcpUserAccess(f.prisma, f.id, f.id, f.id, 'owner', actor)).organizationAuthorized, false)
    const successorIdentity = await f.issueSuccessor()
    const successor = await prepareActorHumanAuthority(f.admission, { ...f.original,
      actionContext: { ...f.original.actionContext, uoaIdentity: successorIdentity } }, { fresh: true })
    assert.equal(successor.decision.status, 'allowed')
    assert.ok(successor.actorContext)
    assert.equal((await resolveMcpUserAccess(f.prisma, f.id, f.id, f.id, undefined,
      successor.actorContext)).organizationAuthorized, true)
    assert.equal((await resolveMcpUserAccess(f.prisma, f.id, f.id, f.id, 'owner', actor)).organizationAuthorized, false,
      'a healthy later proof never replaces the original private carrier')
    assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.id } }), 0)
    assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.id } }), 0)
    assert.deepEqual(await f.prisma.user.findUnique({ where: { id: f.id },
      select: { email: true, displayName: true, avatarUrl: true } }),
    { email: null, displayName: null, avatarUrl: null })
  })
})

databaseTest('OAuth authority outage preserves one-use state; post-exchange withdrawal rolls back new credentials', async () => {
  await withAuthority(async f => {
    const store = createPgOAuthStateStore(f.prisma)
    const started = await startOAuth({ prisma: f.prisma, store, instanceId: f.instance.id,
      actorContext: await f.prepare(), callbackUrl: 'https://nessie.test/callback',
      resolveHost: async () => ['93.184.216.34'] })
    const pending = await store.peek(started.state)
    assert.equal(pending?.teamId, f.id)
    assert.equal(pending?.authorizerOrigin?.actionContext.uoaIdentity?.assuranceCredentialId,
      f.custody.identity.assuranceCredentialId)
    assert.equal(pending?.authorizerOrigin?.actor.roles, undefined)
    const secretPrefix = `secret_oauth_${f.id}_`
    const secretStore = createPgSecretStore(f.prisma, `isolated-${randomUUID()}`, { refPrefix: secretPrefix })
    let exchanges = 0
    const input = { prisma: f.prisma, store, secretStore, humanAuthority: f.admission,
      state: started.state, code: 'provider-code', callbackUrl: 'https://nessie.test/callback',
      tokenExchange: async () => {
        exchanges += 1
        await f.prisma.uoaAssuranceCredential.update({ where: { id: f.custody.identity.assuranceCredentialId },
          data: { revokedAt: new Date() } })
        return { accessToken: 'isolated-provider-token' }
      }, resolveHost: async () => ['93.184.216.34'] }
    f.setUnavailable(true)
    await assert.rejects(completeOAuth(input), error =>
      (error as { authorityStatus?: string }).authorityStatus === 'unavailable')
    assert.ok(await store.peek(started.state))
    assert.equal(exchanges, 0)
    f.setUnavailable(false)
    const secretsBefore = await f.prisma.mcpOAuthSecret.count({ where: { ref: { startsWith: secretPrefix } } })
    await assert.rejects(completeOAuth(input), error =>
      (error as { authorityStatus?: string }).authorityStatus === 'denied')
    assert.equal(exchanges, 1)
    assert.equal(await store.peek(started.state), null)
    assert.equal(await f.prisma.mcpServerCredentialOverride.count({ where: { instanceId: f.instance.id } }), 0)
    assert.equal(await f.prisma.mcpOAuthSecret.count({ where: { ref: { startsWith: secretPrefix } } }), secretsBefore)
  })
})

databaseTest('DeepCRM alerts use only the exact canonical selected-team owner/admin audience', async () => {
  await withAuthority(async f => {
    assert.ok(await f.prisma.integratedProduct.findUnique({ where: { slug: 'deep-crm' } }),
      'DeepCRM catalog product is supplied by the migrated database')
    await f.prisma.productTeamEnablement.create({ data: { organizationId: f.id, teamId: f.id,
      productSlug: 'deep-crm', configuredByUserId: f.id } })
    const input = { organizationId: f.id, teamId: f.id, toolListEtag: 'fixture-v1',
      toolsNeedingGrant: ['fixture.tool'], now: new Date() }
    const sourceActor = await f.prepare()
    const result = await announceDeepCrmToolsSynced({ prisma: f.prisma, sourceActor, rosterTransport: f.deps }, input)
    assert.equal(result.alerted, 2)
    const repeated = await announceDeepCrmToolsSynced({ prisma: f.prisma, sourceActor, rosterTransport: f.deps }, input)
    assert.equal(repeated.alerted, 0)
    const recipients = await f.prisma.userAlert.findMany({ where: { organizationId: f.id },
      select: { user: { select: { uoaSub: true } } } })
    assert.deepEqual(recipients.map(row => row.user.uoaSub).sort(), [f.identity.subject, f.secondSubject].sort())
    assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.id } }), 0)
    assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.id } }), 0)
    await f.prisma.uoaAssuranceCredential.update({ where: { id: f.custody.identity.assuranceCredentialId },
      data: { revokedAt: new Date() } })
    assert.equal((await announceDeepCrmToolsSynced({ prisma: f.prisma, sourceActor, rosterTransport: f.deps },
      { ...input, toolListEtag: 'fixture-v2' })).alerted, 0)
  })
})


databaseTest('OAuth completes with encrypted original custody, pinned PKCE and one-use state', async () => {
  await withAuthority(async f => {
    const store = createPgOAuthStateStore(f.prisma)
    const encryption = `isolated-${randomUUID()}`
    const secretStore = createPgSecretStore(f.prisma, encryption, { refPrefix: `secret_oauth_${f.id}_` })
    const secretResolver = createPgSecretResolver(f.prisma, encryption)
    const started = await startOAuth({ prisma: f.prisma, store, secretStore, secretResolver,
      instanceId: f.instance.id, actorContext: await f.prepare(), callbackUrl: 'https://nessie.test/callback',
      resolveHost: async () => ['93.184.216.34'] })
    const pending = await store.peek(started.state)
    assert.ok(pending?.codeVerifier)
    const input = { prisma: f.prisma, store, secretStore, secretResolver, humanAuthority: f.admission,
      state: started.state, code: 'provider-code', callbackUrl: 'https://nessie.test/callback',
      managerFactory: offlineProbe, resolveHost: async () => ['93.184.216.34'],
      tokenExchange: async (request: { codeVerifier?: string; clientId: string; redirectUri: string }) => {
        assert.equal(request.codeVerifier, pending.codeVerifier)
        assert.equal(request.clientId, 'fixture-client')
        assert.equal(request.redirectUri, pending.redirectUri)
        return { accessToken: 'isolated-provider-token' }
      } }
    assert.deepEqual(await completeOAuth(input), { instanceId: f.instance.id })
    const override = await f.prisma.mcpServerCredentialOverride.findFirstOrThrow({
      where: { instanceId: f.instance.id, principalId: f.id } })
    assert.equal(await secretResolver.resolve(override.credentialRef), 'isolated-provider-token')
    const stored = await f.prisma.mcpOAuthSecret.findUniqueOrThrow({ where: { ref: override.credentialRef } })
    assert.equal(stored.ciphertext.includes('isolated-provider-token'), false)
    assert.equal(await store.peek(started.state), null)
    await assert.rejects(completeOAuth(input))
  })
})

databaseTest('a bound callback refuses a nontransactional store before consuming its provider state', async () => {
  await withAuthority(async f => {
    const store = createPgOAuthStateStore(f.prisma)
    const started = await startOAuth({ prisma: f.prisma, store, instanceId: f.instance.id,
      actorContext: await f.prepare(), callbackUrl: 'https://nessie.test/callback',
      resolveHost: async () => ['93.184.216.34'] })
    let puts = 0
    await assert.rejects(completeOAuth({ prisma: f.prisma, store, humanAuthority: f.admission,
      secretStore: { put: async () => { puts++; return 'secret_uncommitted' } },
      state: started.state, code: 'provider-code', callbackUrl: 'https://nessie.test/callback' }),
    error => (error as { authorityStatus?: string }).authorityStatus === 'unavailable')
    assert.equal(puts, 0)
    assert.ok(await store.peek(started.state))
  })
})


databaseTest('post-token Xero withdrawal preserves the committed secret but cannot write tenant/resources', async () => {
  await withAuthority(async f => {
    await f.prisma.mcpCatalogEntry.update({ where: { id: f.instance.catalogEntryId },
      data: { defaultTransportConfig: { transport: 'first_party', provider: 'xero' } } })
    const store = createPgOAuthStateStore(f.prisma)
    const origin = await captureOAuthAuthority(f.prisma, await f.prepare(), f.instance)
    const state = randomUUID()
    await store.put(state, { ...origin, instanceId: f.instance.id, actorId: f.id, organizationId: f.id,
      expiresAt: Date.now() + 60_000, mode: 'static', redirectUri: 'https://nessie.test/callback',
      clientId: 'fixture-client', tokenEndpoint: 'https://provider.test/token' })
    const secretStore = createPgSecretStore(f.prisma, 'isolated-xero', { refPrefix: `secret_oauth_${f.id}_` })
    await assert.rejects(completeOAuth({ prisma: f.prisma, store, secretStore, humanAuthority: f.admission,
      state, code: 'provider-code', callbackUrl: 'https://nessie.test/callback',
      tokenExchange: async () => ({ accessToken: 'isolated-xero-token' }),
      xeroHttp: { resolveHost: async () => ['93.184.216.34'], fetchImpl: async () => {
        const placed = await f.prisma.mcpServerCredentialOverride.findFirst({ where: { instanceId: f.instance.id } })
        assert.ok(placed, 'the token has already committed before provider resource HTTP')
        await f.prisma.uoaAssuranceCredential.update({ where: { id: f.custody.identity.assuranceCredentialId },
          data: { revokedAt: new Date() } })
        return new Response(JSON.stringify([{ tenantId: randomUUID(), tenantName: 'Company A' },
          { tenantId: randomUUID(), tenantName: 'Company B' }]), { status: 200 })
      } },
    }), error => (error as { authorityStatus?: string }).authorityStatus === 'denied')
    assert.deepEqual((await f.prisma.mcpServerInstance.findUniqueOrThrow({ where: { id: f.instance.id } }))
      .transportConfig, {})
    const placed = await f.prisma.mcpServerCredentialOverride.findFirstOrThrow({ where: { instanceId: f.instance.id } })
    assert.ok(await f.prisma.mcpOAuthSecret.findUnique({ where: { ref: placed.credentialRef } }),
      'a committed credential is retained rather than deleted on a later source refusal')
  })
})

databaseTest('an older callback cannot mutate a healthy successor credential or its connector namespace', async () => {
  await withAuthority(async f => {
    const origin = await captureOAuthAuthority(f.prisma, await f.prepare(), f.instance)
    const record = { ...origin, instanceId: f.instance.id, actorId: f.id, organizationId: f.id,
      expiresAt: Date.now() + 60_000, mode: 'static' as const, redirectUri: 'https://nessie.test/callback' }
    const source = await prepareOAuthAuthority(f.prisma, record, f.admission)
    const store = createPgSecretStore(f.prisma, 'isolated-successor', { refPrefix: `secret_oauth_${f.id}_` })
    const writer = createOAuthCallbackWriter(f.prisma, store, record, source, f.instance)
    const oldRef = await writer.persist({ accessToken: 'old-provider-token' })
    const healthyRef = await store.put({ accessToken: 'healthy-provider-token' })
    await f.prisma.mcpServerCredentialOverride.updateMany({ where: { instanceId: f.instance.id, principalId: f.id },
      data: { credentialRef: healthyRef } })
    await assert.rejects(writer.write(tx => tx.mcpServerInstance.update({ where: { id: f.instance.id },
      data: { transportConfig: { overwritten: true } } })))
    assert.equal((await f.prisma.mcpServerCredentialOverride.findFirstOrThrow({
      where: { instanceId: f.instance.id, principalId: f.id } })).credentialRef, healthyRef)
    assert.deepEqual((await f.prisma.mcpServerInstance.findUniqueOrThrow({ where: { id: f.instance.id } }))
      .transportConfig, {})
    assert.ok(await f.prisma.mcpOAuthSecret.findUnique({ where: { ref: oldRef } }))
    assert.ok(await f.prisma.mcpOAuthSecret.findUnique({ where: { ref: healthyRef } }))
  })
})


databaseTest('provider refusal preserves one-use state on unavailable original authority', async () => {
  await withAuthority(async f => {
    const store = createPgOAuthStateStore(f.prisma)
    const started = await startOAuth({ prisma: f.prisma, store, instanceId: f.instance.id,
      actorContext: await f.prepare(), callbackUrl: 'https://nessie.test/callback',
      resolveHost: async () => ['93.184.216.34'] })
    f.setUnavailable(true)
    await assert.rejects(recordOAuthProviderFailure({ prisma: f.prisma, store, state: started.state,
      failureCode: 'oauth_access_denied', humanAuthority: f.admission }),
    error => (error as { authorityStatus?: string }).authorityStatus === 'unavailable')
    assert.ok(await store.peek(started.state))
    f.setUnavailable(false)
    assert.ok(await recordOAuthProviderFailure({ prisma: f.prisma, store, state: started.state,
      failureCode: 'oauth_access_denied', humanAuthority: f.admission }))
    assert.equal(await store.peek(started.state), null)
    assert.equal(await f.prisma.mcpServerCredentialOverride.count({ where: { instanceId: f.instance.id } }), 0)
  })
})

databaseTest('uncertain callback commit retains the encrypted credential and committed placement', async () => {
  await withAuthority(async f => {
    const origin = await captureOAuthAuthority(f.prisma, await f.prepare(), f.instance)
    const record = { ...origin, instanceId: f.instance.id, actorId: f.id, organizationId: f.id,
      expiresAt: Date.now() + 60_000, mode: 'static' as const, redirectUri: 'https://nessie.test/callback' }
    const source = await prepareOAuthAuthority(f.prisma, record, f.admission)
    const uncertain = new Proxy(f.prisma, { get: (target, property) => property === '$transaction'
      ? async (work: Parameters<typeof f.prisma.$transaction>[0]) => {
        await f.prisma.$transaction(work)
        throw new Error('fixture_commit_ack_lost')
      } : Reflect.get(target, property) })
    const encryption = 'isolated-commit-uncertainty'
    const store = createPgSecretStore(f.prisma, encryption, { refPrefix: `secret_oauth_${f.id}_` })
    const writer = createOAuthCallbackWriter(uncertain, store, record, source, f.instance)
    await assert.rejects(writer.persist({ accessToken: 'committed-provider-token' }), /fixture_commit_ack_lost/)
    const placed = await f.prisma.mcpServerCredentialOverride.findFirstOrThrow({ where: { instanceId: f.instance.id } })
    assert.equal(await createPgSecretResolver(f.prisma, encryption).resolve(placed.credentialRef), 'committed-provider-token')
  })
})
