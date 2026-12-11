import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import Fastify, { type FastifyInstance } from 'fastify'
import { publicEventOccurrenceKey } from '@nessie/db'
import { issueWebhookSecret } from '@nessie/team-admin'
import { createServerContext, type ServerContext } from '../../src/lib/server-context.js'
import { registerGlobalAuthHook } from '../../src/lib/global-auth-hook.js'
import { registerKnowledgePageReadRoutes } from '../../src/routes/knowledge-page-reads.js'
import { registerKnowledgeSpaceRoutes } from '../../src/routes/knowledge-spaces.js'
import { createKnowledgeAccess } from '../../src/routes/knowledge-base-access.js'
import { registerTriggerIntakeRoutes } from '../../src/routes/trigger-intake.js'
import type { RouteDeps } from '../../src/routes/types.js'
import { AGENT_CREDENTIAL_PREFIX } from '../../src/services/mcp-agent/agent-credential.js'
import { seedDefaultPolicies } from '../../src/services/policy-seed.js'
import { issueRefreshToken } from '../../src/services/refresh-token-issuance.js'
import type { SeedScope } from '../../../worker/test-harness/seed-scope.js'

type FixtureRoutes = {
  server?: ServerContext
  role?: string
  register?: (app: FastifyInstance, deps: RouteDeps) => void
  mailFetch?: typeof import('@nessie/runtime').safeFetch
  ticketSteer?: boolean
  documentWrite?: boolean
  ordinaryManual?: boolean
  ordinaryThreadHistory?: boolean
  observeHttpBoundary?: (phase: 'request' | 'response', requestId: string) => void
  versionDownload?: boolean
}

export async function triggerResourceApi(
  t: TestContext, scope: Pick<SeedScope, 'organizationId' | 'projectId' | 'teamId' | 'userId'>, authorId: string, options: FixtureRoutes = {},
) {
  const server = options.server ?? createServerContext()
  if (!options.server) t.after(() => server.disconnectPrismaClient())
  const { prisma } = server
  await prisma.$transaction(tx => seedDefaultPolicies(tx, scope.organizationId, scope.userId))
  const app = Fastify()
  if (options.observeHttpBoundary) {
    const observe = options.observeHttpBoundary
    app.addHook('onRequest', async request => observe('request', request.id))
    app.addHook('onResponse', async request => observe('response', request.id))
  }
  t.after(() => app.close())
  registerGlobalAuthHook(app, server)
  const requestIds = new Set<string>()
  let ingressRequestId: string | undefined
  let signedEvidence: { userId: string; teamId?: string; auth?: string } | undefined
  let observedActor: { requestId: string; principal: string; team: string | undefined } | undefined
  let admittedRequestId: string | undefined
  app.addHook('preHandler', async (request, reply) => {
    ingressRequestId = request.actorContext?.actionContext.requestId
    const actor = request.actorContext
    signedEvidence = actor?.actor.actorType === 'user' ? {
      userId: actor.actor.actorId, teamId: actor.tenant.teamId, auth: request.authenticatedWith,
    } : undefined
    if (['/api/knowledge-base/spaces/:spaceId/pages', '/api/knowledge-base/search',
      '/api/threads/:threadId/messages'].includes(request.routeOptions.url ?? '') && signedEvidence?.auth === 'session') {
      reply.header('x-fixture-resource-user', signedEvidence.userId)
      reply.header('x-fixture-resource-team', signedEvidence.teamId)
      reply.header('x-fixture-resource-request', ingressRequestId)
    }
    if (request.routeOptions.url === '/api/events') {
      const actor = request.actorContext!
      reply.header('x-fixture-request-id', actor.actionContext.requestId)
      reply.header('x-fixture-actor-id', actor.actor.actorId)
      reply.header('x-fixture-team-id', actor.tenant.teamId)
      const body = request.body as { eventType: string; dedupeKey?: string }
      if (body.dedupeKey) reply.header('x-fixture-occurrence-key',
        publicEventOccurrenceKey(actor, body.eventType, body.dedupeKey))
      return
    }
    if (!['/api/knowledge-base/pages/:pageId', '/api/mail/accounts/:source/:accountId/threads/:threadId',
      '/api/task-sets/:id/items/:itemId', '/api/runs/:runId/restart', '/api/approvals/:approvalId/resolve']
      .includes(request.routeOptions.url ?? '')) return
    const context = request.actorContext
    assert.ok(context)
    assert.equal(context.actor.actorType, 'user')
    assert.equal(context.actor.actorId, scope.userId)
    assert.deepEqual(context.actor.roles, [options.role ?? 'member'])
    admittedRequestId = context.actionContext.requestId
    observedActor = { requestId: admittedRequestId, principal: context.actor.actorId, team: context.tenant.teamId }
    reply.header('x-fixture-request-id', admittedRequestId)
    assert.equal(context.tenant.teamId, scope.teamId)
    assert.equal(context.tenant.projectId, scope.projectId)
  })
  const deps = server as RouteDeps
  const knowledge = createKnowledgeAccess(deps)
  if (options.documentWrite) {
    const { registerKnowledgeBaseRoutes } = await import('../../src/routes/knowledge-base.js')
    registerKnowledgeBaseRoutes(app, deps)
  } else {
    registerKnowledgePageReadRoutes(app, deps, knowledge)
    registerKnowledgeSpaceRoutes(app, deps, knowledge)
    if (options.versionDownload) {
      const { registerKnowledgeBaseFileRoutes } = await import('../../src/routes/knowledge-base-files.js')
      const { createFileService, getStorage } = await import('@nessie/runtime')
      const storageConfig = server.config.storage
      const fileService = createFileService({
        prisma, storage: getStorage(storageConfig), maxUploadBytes: storageConfig.maxUploadBytes,
        signedDownloadMinBytes: storageConfig.signedDownloadMinBytes,
      })
      registerKnowledgeBaseFileRoutes(app, { ...deps, fileService })
    }
  }
  if (options.ordinaryManual) {
    const { registerTriggerRoutes } = await import('../../src/routes/triggers.js')
    const { registerThreadRoutes } = await import('../../src/routes/threads.js')
    const { registerSearchRoutes } = await import('../../src/routes/search.js')
    const { createLivePersonDisplayResolver } = await import('@nessie/team-admin')
    const signedDeps = { ...deps, personDisplays: createLivePersonDisplayResolver(), sharedModelClient: null }
    registerTriggerRoutes(app, signedDeps)
    registerThreadRoutes(app, signedDeps)
    registerSearchRoutes(app, signedDeps)
  } else registerTriggerIntakeRoutes(app, deps)
  if (options.ordinaryThreadHistory && !options.ordinaryManual) {
    const { registerThreadRoutes } = await import('../../src/routes/threads.js')
    const { createLivePersonDisplayResolver } = await import('@nessie/team-admin')
    registerThreadRoutes(app, { ...deps, personDisplays: createLivePersonDisplayResolver(), sharedModelClient: null })
  }
  if (options.mailFetch) {
    const { registerConnectedMailRoutes } = await import('../../src/routes/connected-mail.js')
    registerConnectedMailRoutes(app, deps, options.mailFetch)
  }
  if (options.ticketSteer) {
    const { createLivePersonDisplayResolver } = await import('@nessie/team-admin')
    const { registerCreateThreadMessageRoute } = await import('../../src/routes/thread-message-create.js')
    registerCreateThreadMessageRoute(app, { ...deps, sharedModelClient: null,
      personDisplays: createLivePersonDisplayResolver(),
      realtimeHub: { publishWs: async () => undefined },
    } as unknown as RouteDeps)
  }
  options.register?.(app, deps)
  const session = async (userId: string, role: string) => {
    const input = { userId, organizationId: scope.organizationId, projectId: scope.projectId,
      teamId: scope.teamId, providerId: 'local', providerType: 'local-bootstrap' as const }
    const issued = await server.buildSessionForUser({ ...input, roles: [role] })
    await issueRefreshToken(prisma, { ...input, sessionId: issued.sessionId, ttlSeconds: 3600 })
    return { authorization: `Bearer ${issued.token}` }
  }
  const postEvent = async (eventType: string, dedupeKey: string, publisher = authorId) => app.inject({
    method: 'POST', url: '/api/events', headers: await session(publisher, 'admin'), payload: { eventType, dedupeKey },
  })
  const member = await session(scope.userId, options.role ?? 'member')
  const authenticated = async (method: 'GET' | 'POST', url: string, payload?: Record<string, string>) => {
    const anonymous = await app.inject({ method, url, payload })
    assert.equal(anonymous.statusCode, 401, anonymous.body)
    admittedRequestId = undefined
    const response = await app.inject({ method, url, headers: member, payload })
    assert.ok(admittedRequestId && !requestIds.has(admittedRequestId))
    assert.ok(observedActor)
    assert.equal(observedActor.requestId, admittedRequestId)
    requestIds.add(admittedRequestId)
    return { status: response.statusCode, body: response.body, ...observedActor }
  }
  return {
    async observeSignedResource(method: 'GET' | 'POST', url: string,
      payload?: Record<string, unknown>, userId = scope.userId) {
      const headers = userId === scope.userId ? member : await session(userId, 'member')
      const response = await app.inject({ method, url, headers, ...(payload ? { payload } : {}) })
      const requestId = response.headers['x-fixture-resource-request']
      assert.equal(response.headers['x-fixture-resource-user'], userId)
      assert.equal(response.headers['x-fixture-resource-team'], scope.teamId)
      assert.ok(typeof requestId === 'string' && requestId)
      return { status: response.statusCode, body: response.body, requestId, principal: userId, team: scope.teamId }
    },
    async observeVersionDownload(pageId: string, versionId: string, userId = scope.userId) {
      const path = `/api/knowledge-base/pages/${pageId}/versions/${versionId}/download`
      const headers = userId === scope.userId ? member : await session(userId, 'member')
      ingressRequestId = undefined
      const response = await app.inject({ method: 'GET', url: path, headers })
      assert.ok(ingressRequestId)
      assert.deepEqual(signedEvidence, { userId, teamId: scope.teamId, auth: 'session' })
      return { status: response.statusCode, body: response.body, raw: response.rawPayload,
        contentType: response.headers['content-type'], requestId: ingressRequestId, signedEvidence, pageId, versionId }
    },
    async manual(triggerId: string, dedupeKey: string) {
      assert.ok(options.ordinaryManual)
      const response = await this.request('POST', `/api/triggers/${triggerId}/fire`, { dedupeKey })
      assert.equal(response.status, 202, response.body)
      assert.ok(response.requestId)
      assert.deepEqual(signedEvidence, { userId: scope.userId, teamId: scope.teamId, auth: 'session' })
      return { ...response, signedEvidence }
    },
    async observeRecipient(url: string, userId: string) {
      assert.ok(options.ordinaryManual)
      ingressRequestId = undefined
      const headers = userId === scope.userId ? member : await session(userId, 'member')
      const response = await app.inject({ method: 'GET', url, headers })
      assert.ok(ingressRequestId)
      assert.deepEqual(signedEvidence, { userId, teamId: scope.teamId, auth: 'session' })
      return { url, status: response.statusCode, body: response.body, requestId: ingressRequestId, signedEvidence }
    },
    async callTool(token: string, name: string, args: Record<string, unknown>) {
      const response = await app.inject({ method: 'POST', url: '/mcp', headers: {
        authorization: 'Bearer ' + token, accept: 'application/json, text/event-stream',
      }, payload: { jsonrpc: '2.0', id: randomUUID(), method: 'tools/call', params: { name, arguments: args } } })
      assert.equal(response.statusCode, 200, response.body)
      const data = response.body.split('\n').find(line => line.startsWith('data: '))?.slice(6) ?? response.body
      const envelope = JSON.parse(data)
      assert.ok(!envelope.error, data)
      assert.ok(!envelope.result.isError, data)
      return JSON.parse(envelope.result.content[0].text)
    },
    async post(url: string, payload: Record<string, unknown>) {
      return app.inject({ method: 'POST', url, headers: member, payload })
    },
    async createMemberGrantedPrivateSpace() {
      const response = await app.inject({ method: 'POST', url: '/api/knowledge-base/spaces', headers: member,
        payload: { name: 'Fixture without a personal owner', visibility: 'private', memberUserIds: [authorId] } })
      assert.equal(response.statusCode, 201, response.body)
      const { id } = response.json().data
      const space = await prisma.knowledgeSpace.findUniqueOrThrow({
        where: { id }, select: { id: true, organizationId: true, teamId: true, ownerAgentId: true,
          userId: true, visibility: true, members: { select: { userId: true } } },
      })
      assert.equal(space.userId, null)
      assert.equal(space.ownerAgentId, null)
      assert.equal(space.visibility, 'private')
      assert.ok(space.members.some(member => member.userId === authorId))
      return { body: response.body, status: response.statusCode, space }
    },
    async request(method: 'GET' | 'POST' | 'DELETE', url: string, payload?: Record<string, unknown>) {
      ingressRequestId = undefined
      const response = await app.inject({ method, url, headers: member, ...(payload ? { payload } : {}) })
      return { status: response.statusCode, body: response.body, requestId: ingressRequestId }
    },
    async readMailThread(accountId: string, threadId: string) {
      assert.ok(options.mailFetch, 'A synthetic provider is required for mailbox evidence')
      return app.inject({ method: 'GET', url: `/api/mail/accounts/gmail/${accountId}/threads/${threadId}`,
        headers: member })
    },
    async postSteer(threadId: string, content: string, userId = scope.userId) {
      const headers = userId === scope.userId ? member : await session(userId, 'member')
      return app.inject({ method: 'POST', url: `/api/threads/${threadId}/messages`, headers, payload: { content } })
    },
    async createPage(spaceId: string, title: string, body: string) {
      return app.inject({ method: 'POST', url: `/api/knowledge-base/spaces/${spaceId}/pages`,
        headers: member, payload: { title, body } })
    },
    async publishPage(pageId: string, expectedVersionId: string) {
      return app.inject({ method: 'POST', url: `/api/knowledge-base/pages/${pageId}/publish`,
        headers: member, payload: { expectedVersionId } })
    },
    async checkAgentCredentialScope(pageId: string, versionId?: string) {
      // This route refuses the credential class before looking up any token.
      const path = `/api/knowledge-base/pages/${pageId}`
      const url = versionId ? `${path}/versions/${versionId}/download` : path
      const response = await app.inject({ method: 'GET', url,
        headers: { authorization: `Bearer ${AGENT_CREDENTIAL_PREFIX}${randomUUID()}` } })
      assert.equal(response.statusCode, 403, response.body)
      assert.equal(response.json().error.code, 'AGENT_CREDENTIAL_OUT_OF_SCOPE')
      return { status: response.statusCode, body: response.body }
    },
    async observeRead(pageId: string) {
      const result = await authenticated('GET', '/api/knowledge-base/pages/' + pageId)
      return { ...result, pageId }
    },
    observeItem: (setId: string, itemId: string) => authenticated('GET', `/api/task-sets/${setId}/items/${itemId}`),
    approve: (id: string) => authenticated('POST', '/api/approvals/' + id + '/resolve', { resolution: 'approved' }),
    restart: (id: string) => authenticated('POST', '/api/runs/' + id + '/restart'),
    async read(pageId: string, text: string, allowed: boolean) {
      const response = await this.observeRead(pageId)
      assert.equal(response.status, allowed ? 200 : 403, response.body)
      if (allowed) {
        const { data } = JSON.parse(response.body)
        assert.equal(data.id, pageId)
        assert.ok(data.latestVersion.body.includes(text))
      } else assert.ok(!response.body.includes(text))
      return { status: response.status, requestId: response.requestId }
    },
    postEvent,
    async publish(eventType: string, dedupeKey: string) {
      // The publisher is a different principal from the private trigger's owner.
      await prisma.organizationMember.update({ where: { organizationId_userId: {
        organizationId: scope.organizationId, userId: authorId,
      } }, data: { role: 'admin' } })
      const response = await postEvent(eventType, dedupeKey)
      assert.equal(response.statusCode, 202, response.body)
      const key = response.headers['x-fixture-occurrence-key']
      assert.ok(typeof key === 'string' && key.length)
      return key
    },
    async webhook(triggerId: string, dedupeKey: string) {
      const issued = await issueWebhookSecret(prisma, {
        organizationId: scope.organizationId, triggerId, viewerUserId: scope.userId,
      })
      assert.equal(issued.kind, 'issued')
      const response = await app.inject({ method: 'POST', url: '/api/triggers/webhook',
        headers: { authorization: `Bearer ${issued.secret}`, 'x-nessie-delivery-id': dedupeKey }, payload: {} })
      assert.equal(response.statusCode, 202, response.body)
      return `trigger-webhook:${triggerId}:${dedupeKey}`
    },
  }
}
