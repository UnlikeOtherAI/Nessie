import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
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
  observeMeasuredRequest?: (phase: 'request' | 'response', transportId: string, attempt?: string, requestId?: string) => void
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
  if (options.observeMeasuredRequest) {
    const observe = options.observeMeasuredRequest
    const markedAttempt = (header: unknown) => typeof header === 'string' ? header : undefined
    app.addHook('onRequest', async request => {
      observe('request', request.id, markedAttempt(request.headers['x-permissions-attempt']))
    })
    app.addHook('onResponse', async request => {
      observe('response', request.id, markedAttempt(request.headers['x-permissions-attempt']),
        request.actorContext?.actionContext.requestId)
    })
  }
  t.after(() => app.close())
  registerGlobalAuthHook(app, server)
  const requestIds = new Set<string>()
  const evidenceAttempt = new AsyncLocalStorage<string>()
  app.addHook('preHandler', async (request, reply) => {
    const actor = request.actorContext
    if (!actor) return
    reply.header('x-fixture-request-id', actor.actionContext.requestId)
    if (actor.tenant.teamId) reply.header('x-fixture-team-id', actor.tenant.teamId)
    if (actor.tenant.projectId) reply.header('x-fixture-project-id', actor.tenant.projectId)
    reply.header('x-fixture-actor-id', actor.actor.actorId)
    if (actor.actor.actorType === 'user') {
      if (actor.actor.roles) reply.header('x-fixture-actor-roles', JSON.stringify(actor.actor.roles))
      if (request.authenticatedWith) reply.header('x-fixture-auth', request.authenticatedWith)
    }
    if (request.routeOptions.url === '/api/v1/workflows/events') {
      const body = request.body as { eventType: string; dedupeKey?: string }
      if (body.dedupeKey) reply.header('x-fixture-occurrence-key',
        publicEventOccurrenceKey(actor, body.eventType, body.dedupeKey))
    }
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
    method: 'POST', url: '/api/v1/workflows/events', headers: await session(publisher, 'admin'), payload: { eventType, dedupeKey },
  })
  const member = await session(scope.userId, options.role ?? 'member')
  const evidenceActors = new Map([[scope.userId, member]])
  const signedActor = (userId: string) => evidenceActors.get(userId) ?? session(userId, 'member')
  const signedHeaders = (headers: { authorization: string }) => {
    const attempt = evidenceAttempt.getStore()
    return attempt ? { ...headers, 'x-permissions-attempt': attempt } : headers
  }
  const observeSigned = (headers: Record<string, unknown>, userId: string) => {
    const requestId = headers['x-fixture-request-id']
    assert.ok(typeof requestId === 'string' && requestId)
    const signedEvidence = { userId: headers['x-fixture-actor-id'], teamId: headers['x-fixture-team-id'],
      auth: headers['x-fixture-auth'] }
    assert.deepEqual(signedEvidence, { userId, teamId: scope.teamId, auth: 'session' })
    assert.ok(!requestIds.has(requestId), 'each signed fixture call has its own request ID')
    requestIds.add(requestId)
    return { requestId, signedEvidence: { userId, teamId: scope.teamId, auth: 'session' } }
  }
  const authenticated = async (method: 'GET' | 'POST', url: string, payload?: Record<string, string>) => {
    const anonymous = await app.inject({ method, url, payload })
    assert.equal(anonymous.statusCode, 401, anonymous.body)
    const response = await app.inject({ method, url, headers: signedHeaders(member), payload })
    const { requestId } = observeSigned(response.headers, scope.userId)
    assert.equal(response.headers['x-fixture-actor-roles'], JSON.stringify([options.role ?? 'member']))
    assert.equal(response.headers['x-fixture-project-id'], scope.projectId)
    return { status: response.statusCode, body: response.body, requestId, principal: scope.userId, team: scope.teamId }
  }
  return {
    withEvidenceAttempt<T>(attempt: string, invoke: () => Promise<T>): Promise<T> {
      return evidenceAttempt.run(attempt, invoke)
    },
    async prepareEvidenceActors(userIds: readonly string[]): Promise<void> {
      for (const userId of userIds) {
        if (!evidenceActors.has(userId)) evidenceActors.set(userId, await session(userId, 'member'))
      }
    },
    async observeSignedResource(method: 'GET' | 'POST' | 'PATCH', url: string,
      payload?: Record<string, unknown>, userId = scope.userId) {
      const headers = await signedActor(userId)
      const response = await app.inject({
        method, url, headers: signedHeaders(headers), ...(payload ? { payload } : {}),
      })
      const { requestId } = observeSigned(response.headers, userId)
      return { status: response.statusCode, body: response.body, requestId, principal: userId, team: scope.teamId }
    },
    async observeVersionDownload(pageId: string, versionId: string, userId = scope.userId) {
      const path = `/api/v1/knowledge/pages/${pageId}/versions/${versionId}/download`
      const headers = await signedActor(userId)
      const response = await app.inject({ method: 'GET', url: path, headers: signedHeaders(headers) })
      const { requestId, signedEvidence } = observeSigned(response.headers, userId)
      return { status: response.statusCode, body: response.body, raw: response.rawPayload,
        contentType: response.headers['content-type'], requestId, signedEvidence, pageId, versionId }
    },
    async manual(triggerId: string, dedupeKey: string) {
      assert.ok(options.ordinaryManual)
      const response = await app.inject({ method: 'POST', url: `/api/v1/workflows/triggers/${triggerId}/fire`,
        headers: signedHeaders(member), payload: { dedupeKey } })
      assert.equal(response.statusCode, 202, response.body)
      const proof = observeSigned(response.headers, scope.userId)
      return { status: response.statusCode, body: response.body, ...proof }
    },
    async observeRecipient(url: string, userId: string) {
      assert.ok(options.ordinaryManual)
      const headers = await signedActor(userId)
      const response = await app.inject({ method: 'GET', url, headers: signedHeaders(headers) })
      const proof = observeSigned(response.headers, userId)
      return { url, status: response.statusCode, body: response.body, ...proof }
    },
    async initializePairedChat(token: string) {
      const id = randomUUID()
      const response = await app.inject({ method: 'POST', url: '/mcp', headers: {
        ...signedHeaders({ authorization: 'Bearer ' + token }), accept: 'application/json, text/event-stream',
      }, payload: { jsonrpc: '2.0', id, method: 'initialize', params: { protocolVersion: '2025-11-25',
        capabilities: {}, clientInfo: { name: 'synthetic-page-reader', version: '1' } } } })
      assert.equal(response.statusCode, 200)
      const data = response.body.split('\n').find(line => line.startsWith('data: '))?.slice(6) ?? response.body
      const reply = JSON.parse(data)
      assert.equal(reply.id, id)
      assert.match(reply.result.protocolVersion, /^\d{4}-\d{2}-\d{2}$/)
      return { rpcId: id, protocolVersion: reply.result.protocolVersion as string }
    },
    async callTool(token: string, name: string, args: Record<string, unknown>, protocolVersion?: string) {
      const response = await app.inject({ method: 'POST', url: '/mcp', headers: {
        ...signedHeaders({ authorization: 'Bearer ' + token }), accept: 'application/json, text/event-stream',
        ...(protocolVersion ? { 'mcp-protocol-version': protocolVersion } : {}),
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
      const response = await app.inject({ method: 'POST', url: '/api/v1/knowledge/spaces', headers: member,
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
      const response = await app.inject({
        method, url, headers: signedHeaders(member), ...(payload ? { payload } : {}),
      })
      const requestId = response.headers['x-fixture-request-id']
      return { status: response.statusCode, body: response.body, requestId: typeof requestId === 'string'
        ? requestId : undefined }
    },
    async readMailThread(accountId: string, threadId: string) {
      assert.ok(options.mailFetch, 'A synthetic provider is required for mailbox evidence')
      return app.inject({ method: 'GET', url: `/api/v1/comms/mail/accounts/gmail/${accountId}/threads/${threadId}`,
        headers: member })
    },
    async postSteer(threadId: string, content: string, userId = scope.userId) {
      const headers = userId === scope.userId ? member : await session(userId, 'member')
      return app.inject({ method: 'POST', url: `/api/v1/messaging/threads/${threadId}/messages`, headers, payload: { content } })
    },
    async createPage(spaceId: string, title: string, body: string) {
      return app.inject({ method: 'POST', url: `/api/v1/knowledge/spaces/${spaceId}/pages`,
        headers: member, payload: { title, body } })
    },
    async publishPage(pageId: string, expectedVersionId: string) {
      return app.inject({ method: 'POST', url: `/api/v1/knowledge/pages/${pageId}/publish`,
        headers: member, payload: { expectedVersionId } })
    },
    async checkAgentCredentialScope(pageId: string, versionId?: string) {
      // This route refuses the credential class before looking up any token.
      const path = `/api/v1/knowledge/pages/${pageId}`
      const url = versionId ? `${path}/versions/${versionId}/download` : path
      const response = await app.inject({ method: 'GET', url,
        headers: { authorization: `Bearer ${AGENT_CREDENTIAL_PREFIX}${randomUUID()}` } })
      assert.equal(response.statusCode, 403, response.body)
      assert.equal(response.json().error.code, 'AGENT_CREDENTIAL_OUT_OF_SCOPE')
      return { status: response.statusCode, body: response.body }
    },
    async observeRead(pageId: string) {
      const result = await authenticated('GET', '/api/v1/knowledge/pages/' + pageId)
      return { ...result, pageId }
    },
    observeItem: (setId: string, itemId: string) => authenticated('GET', `/api/v1/tasks/task-sets/${setId}/items/${itemId}`),
    approve: (id: string) => authenticated('POST', '/api/v1/workflows/approvals/' + id + '/resolve', { resolution: 'approved' }),
    restart: (id: string) => authenticated('POST', '/api/v1/agents/runs/' + id + '/restart'),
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
