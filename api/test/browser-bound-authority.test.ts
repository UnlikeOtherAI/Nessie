import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { BROWSER_OPEN_TOOL_ID, prepareUoaEntitlementRead, PreparedUoaReadExpired, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { privateAgentHomeKey, type AuthorizedActionContext, type UoaSessionIdentity } from '@nessie/schemas'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { prepareBrowserImportAuthority } from '../src/services/browser-import-authority.js'
import { browserScopeFor, mayDriveBrowserSession } from '../src/routes/browser-cloud-access.js'
import { loadFreshPrivateImportTarget } from '../src/routes/browser-cookie-imports.js'
import { registerBrowserCloudControlRoutes } from '../src/routes/browser-cloud-controls.js'
import { registerBrowserCloudDirectRoutes } from '../src/routes/browser-cloud-direct.js'
import { registerBrowserCloudViewerRoutes } from '../src/routes/browser-cloud-viewer.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('bound browser HTTP and locked control use current actor and exact team without identity copies', async (t) => {
  const prisma = new PrismaClient()
  const app = Fastify()
  const organizationId = randomUUID()
  const userId = randomUUID()
  const subject = `browser-subject-${randomUUID()}`
  const externalOrgId = `browser-org-${randomUUID()}`
  const teamId = randomUUID()
  const otherTeamId = randomUUID()
  const externalTeamId = `browser-team-${randomUUID()}`
  const otherExternalTeamId = `browser-team-${randomUUID()}`
  const identity: UoaSessionIdentity = {
    organizationId: externalOrgId, subject, teamId: externalTeamId, tokenVersion: 7,
  }
  const actor: AuthorizedActionContext = {
    actor: { actorId: userId, actorType: 'user', roles: ['owner'] },
    tenant: { organizationId, teamId }, actionContext: { requestId: randomUUID(), uoaIdentity: identity },
  }
  let available = true
  let member = true
  let reads = 0
  let locked = false
  const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
    .export({ format: 'pem', type: 'pkcs1' }).toString()
  const entitlementDeps: ResolveLiveEntitlementsDeps = {
    settings: { authBaseUrl: 'https://uoa.example.test', clientSecret: 'browser-fixture-secret',
      configUrl: 'https://nessie.example.test/config', kid: 'browser-fixture', privateKeyPem,
      sourceDomain: 'nessie.example.test' },
    uoaConfigured: true,
    resolveHost: async () => ['8.8.8.8'],
    fetchImpl: async (url) => {
      assert.equal(locked, false, 'UOA I/O never runs inside the browser transaction')
      assert.equal(new URL(String(url)).pathname, '/org/me')
      reads += 1
      if (!available) return new Response('', { status: 503 })
      return Response.json({ org: { org_id: externalOrgId, org_role: 'owner',
        teams: member ? [externalTeamId] : [], team_roles: member ? { [externalTeamId]: 'admin' } : {} } })
    },
  }
  const deps = {
    prisma, encryptionKeyRing: undefined, uoaEntitlementDeps: entitlementDeps,
    requireActorContext: () => actor, requireUserActor: () => true,
    authenticateRequest: async () => null,
  }
  const operations = { homepageFor: async () => 'https://example.test/' }
  registerApiErrorHandler(app)
  registerBrowserCloudControlRoutes(app, { deps, operations })
  registerBrowserCloudDirectRoutes(app, { deps, operations,
    secretResolver: { resolve: async () => null }, sendCloudBrowserError: () => false })
  registerBrowserCloudViewerRoutes(app, deps)
  try {
    await prisma.organization.create({ data: { id: organizationId, name: null, externalOrgId } })
    await prisma.user.create({ data: { id: userId, uoaSub: subject } })
    await prisma.organizationPrincipal.create({ data: { organizationId, userId, uoaSub: subject } })
    await prisma.productAccountLink.create({ data: { organizationId, userId, productSlug: 'nessie',
      status: 'linked', uoaSub: subject, uoaTokenVersion: 7,
      // Ambient metadata is deliberately another team; only the request identity admits this operation.
      activeOrgId: externalOrgId, activeTeamId: otherExternalTeamId } })
    const project = await prisma.project.create({ data: { name: null, organizationId } })
    await prisma.team.create({ data: { id: teamId, projectId: project.id, name: null, externalOrgId, externalTeamId } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId } })
    const otherProject = await prisma.project.create({ data: { name: null, organizationId } })
    await prisma.team.create({ data: { id: otherTeamId, projectId: otherProject.id, name: null,
      externalOrgId, externalTeamId: otherExternalTeamId } })
    await prisma.project.update({ where: { id: otherProject.id }, data: { teamId: otherTeamId } })
    const channel = await prisma.channel.create({ data: { label: 'Browser self conversation',
      organizationId, teamId, projectId: project.id,
      type: 'dm', visibility: 'private', dmKey: `self:${userId}:${teamId}`,
      members: { create: { userId } } } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id } })
    const connection = await prisma.cloudBrowserConnection.create({ data: { organizationId,
      createdByUserId: userId, scope: 'organization', apiKeyRef: `browser-${randomUUID()}` } })
    const store = await prisma.agentBrowser.create({ data: { organizationId, teamId, kind: 'personal',
      principalUserId: userId, connectionId: connection.id, browserbaseContextId: randomUUID() } })
    const browser = await prisma.cloudBrowser.create({ data: { organizationId, connectionId: connection.id,
      agentBrowserId: store.id, sessionKind: 'personal', status: 'active', interactionTransport: 'mediated',
      expiresAt: new Date(Date.now() + 60_000) } })
    const session = await prisma.cloudBrowserSession.create({ data: { organizationId, browserId: browser.id,
      threadId: thread.id, requestedByUserId: userId, sessionKind: 'personal', status: 'active',
      expiresAt: new Date(Date.now() + 60_000) } })
    const control = () => app.inject({ method: 'POST', url: `/api/browser-sessions/${session.id}/control`, payload: {} })
    const detail = () => app.inject({ method: 'GET', url: `/api/browser-sessions/${session.id}` })
    const face = () => app.inject({
      method: 'GET', url: `/api/threads/${thread.id}/browser/direct?session=personal`,
    })
    const prepare = () => prepareUoaEntitlementRead(
      prisma, { organizationId, userId, uoaIdentity: identity }, entitlementDeps,
    )
    const drive = async (receipt: Awaited<ReturnType<typeof prepare>>) => prisma.$transaction(async tx => {
      locked = true
      try {
        return await mayDriveBrowserSession(tx, { actorContext: actor, sessionId: session.id,
          preparedUoaRead: receipt, entitlementDeps })
      } finally { locked = false }
    })

    await t.test('HTTP reads and a real claim succeed with distinct local and external IDs', async () => {
      for (const request of [face, detail, control]) {
        const response = await request()
        assert.equal(response.statusCode, 200, response.body)
      }
      assert.equal((await detail()).json().data.canControl, true)
      assert.equal(await prisma.agentBrowserLogin.count({ where: { agentBrowserId: store.id, userId } }), 1)
      assert.ok(reads > 0)
    })
    await t.test('a bound private agent keeps its personal session and real one-person home', async () => {
      const agent = await prisma.agent.create({ data: { name: 'Private browser', organizationId,
        ownerUserId: userId, teamId, projectId: project.id, visibility: 'private',
        toolPolicy: { [BROWSER_OPEN_TOOL_ID]: true } } })
      const home = await prisma.channel.create({ data: { label: 'Private browser home',
        organizationId, teamId, projectId: project.id,
        type: 'dm', visibility: 'private',
        dmKey: privateAgentHomeKey({ agentId: agent.id, organizationId, ownerUserId: userId }),
        members: { create: { userId } } } })
      const homeThread = await prisma.thread.create({ data: { channelId: home.id } })
      await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: home.id } })
      await prisma.cloudBrowserConnection.create({ data: { organizationId, userId, createdByUserId: userId,
        scope: 'user', apiKeyRef: `private-browser-${randomUUID()}` } })
      const input = { organizationId, agentId: agent.id, viewerId: userId, userId, teamId,
        channelId: home.id, threadId: homeThread.id, uoaIdentity: identity, entitlementDeps }
      assert.equal((await browserScopeFor(prisma, input))?.principalUserId, userId)
      assert.equal(await browserScopeFor(prisma, { ...input, teamId: otherTeamId }), null)
      assert.ok(await loadFreshPrivateImportTarget(prisma, input))
      assert.equal(await loadFreshPrivateImportTarget(prisma, { ...input, teamId: otherTeamId }), null)
      const live = await prisma.cloudBrowserSession.create({ data: { organizationId, browserId: browser.id,
        agentId: agent.id, threadId: homeThread.id, requestedByUserId: userId,
        sessionKind: 'personal', status: 'active', expiresAt: new Date(Date.now() + 60_000) } })
      const response = await app.inject({ method: 'GET', url: `/api/browser-sessions/${live.id}` })
      assert.equal(response.statusCode, 200, response.body)
      assert.equal(response.json().data.canControl, true)
      await prisma.agentBinding.deleteMany({ where: { agentId: agent.id, channelId: home.id } })
      assert.equal((await app.inject({ method: 'GET', url: `/api/browser-sessions/${live.id}` })).statusCode, 404)
      assert.equal(await loadFreshPrivateImportTarget(prisma, input), null)
    })
    await t.test('org owner cannot cross selected teams or omit current identity', async () => {
      actor.tenant.teamId = otherTeamId
      for (const request of [face, detail, control]) assert.equal((await request()).statusCode, 404)
      actor.tenant.teamId = teamId
      delete actor.actionContext.uoaIdentity
      assert.equal((await detail()).statusCode, 404)
      actor.actionContext.uoaIdentity = { ...identity, teamId: otherExternalTeamId }
      assert.equal((await control()).statusCode, 404)
      actor.actionContext.uoaIdentity = identity
    })
    await t.test('revocation denies and an upstream outage remains retryable', async () => {
      member = false
      assert.equal((await control()).statusCode, 404)
      member = true
      available = false
      const response = await detail()
      assert.equal(response.statusCode, 503, response.body)
      assert.equal(response.headers['retry-after'], '5')
      available = true
    })
    await t.test('locked receipt checks the current binding, expires, and does not fetch', async () => {
      const receipt = await prepare()
      const before = reads
      assert.equal(await drive(receipt), true)
      assert.equal(reads, before)
      await prisma.productAccountLink.updateMany({ where: { organizationId, userId }, data: { uoaTokenVersion: 8 } })
      assert.equal(await drive(receipt), false)
      assert.equal(reads, before)
      await prisma.productAccountLink.updateMany({ where: { organizationId, userId }, data: { uoaTokenVersion: 7 } })
      const expiring = await prepare()
      await delay(1_050)
      await assert.rejects(drive(expiring), PreparedUoaReadExpired)
    })
    await t.test('a signed import uses the offer team and a canonical receipt, never ambient team metadata', async () => {
      const authority = await prepareBrowserImportAuthority(
        prisma, { organizationId, actorId: userId, teamId }, entitlementDeps,
      )
      assert.ok(authority)
      assert.deepEqual(authority.uoaIdentity, identity)
      const before = reads
      assert.equal(await drive(authority.preparedUoaRead), true)
      assert.equal(reads, before)
      await prisma.productAccountLink.updateMany({ where: { organizationId, userId }, data: { status: 'revoked' } })
      assert.equal(await prepareBrowserImportAuthority(
        prisma, { organizationId, actorId: userId, teamId }, entitlementDeps,
      ), null)
      assert.equal(reads, before)
      await prisma.productAccountLink.updateMany({ where: { organizationId, userId }, data: { status: 'linked' } })
    })
    await t.test('unknown implementation failures retain HTTP 500', async () => {
      assert.ok(entitlementDeps.settings)
      entitlementDeps.settings.privateKeyPem = 'not a private key'
      assert.equal((await detail()).statusCode, 500)
      entitlementDeps.settings.privateKeyPem = privateKeyPem
    })
    await t.test('bound reads and writes never create membership or profile copies', async () => {
      assert.equal(await prisma.organizationMember.count({ where: { organizationId } }), 0)
      assert.equal(await prisma.teamMember.count({ where: { teamId: { in: [teamId, otherTeamId] } } }), 0)
      assert.deepEqual(await prisma.user.findUniqueOrThrow({ where: { id: userId },
        select: { displayName: true, email: true, avatarUrl: true, passwordHash: true } }),
      { displayName: null, email: null, avatarUrl: null, passwordHash: null })
    })
  } finally {
    await app.close()
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  }
})
