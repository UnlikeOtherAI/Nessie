import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import Fastify, { type FastifyInstance } from 'fastify'
import { issueWebhookSecret } from '@nessie/team-admin'
import { createServerContext } from '../../src/lib/server-context.js'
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

export async function triggerResourceApi(t: TestContext, scope: Pick<SeedScope, 'organizationId' | 'projectId' | 'teamId' | 'userId'>, authorId: string, role = 'member',
  extra?: (app: FastifyInstance, deps: RouteDeps) => void) {
  const server = createServerContext()
  t.after(() => server.disconnectPrismaClient())
  const { prisma } = server
  await prisma.$transaction(tx => seedDefaultPolicies(tx, scope.organizationId, scope.userId))
  const app = Fastify()
  t.after(() => app.close())
  registerGlobalAuthHook(app, server)
  const requestIds = new Set<string>()
  let admittedRequestId: string | undefined
  app.addHook('preHandler', async request => {
    if (!['/api/knowledge-base/pages/:pageId', '/api/task-sets/:id/items/:itemId',
      '/api/runs/:runId/restart', '/api/approvals/:approvalId/resolve'].includes(request.routeOptions.url ?? '')) return
    const context = request.actorContext
    assert.ok(context)
    assert.equal(context.actor.actorType, 'user')
    assert.equal(context.actor.actorId, scope.userId)
    assert.deepEqual(context.actor.roles, [role])
    admittedRequestId = context.actionContext.requestId
    assert.equal(context.tenant.teamId, scope.teamId)
    assert.equal(context.tenant.projectId, scope.projectId)
  })
  const deps = server as RouteDeps
  const knowledge = createKnowledgeAccess(deps)
  registerKnowledgePageReadRoutes(app, deps, knowledge)
  registerKnowledgeSpaceRoutes(app, deps, knowledge)
  registerTriggerIntakeRoutes(app, deps)
  extra?.(app, deps)
  const session = async (userId: string, role: string) => {
    const input = { userId, organizationId: scope.organizationId, projectId: scope.projectId,
      teamId: scope.teamId, providerId: 'local', providerType: 'local-bootstrap' as const }
    const issued = await server.buildSessionForUser({ ...input, roles: [role] })
    await issueRefreshToken(prisma, { ...input, sessionId: issued.sessionId, ttlSeconds: 3600 })
    return { authorization: `Bearer ${issued.token}` }
  }
  const member = await session(scope.userId, role)
  const authenticated = async (method: 'GET' | 'POST', url: string, payload?: Record<string, string>) => {
    const anonymous = await app.inject({ method, url, payload })
    assert.equal(anonymous.statusCode, 401, anonymous.body)
    admittedRequestId = undefined
    const response = await app.inject({ method, url, headers: member, payload })
    assert.ok(admittedRequestId && !requestIds.has(admittedRequestId))
    requestIds.add(admittedRequestId)
    return { status: response.statusCode, body: response.body, requestId: admittedRequestId }
  }
  return {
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
    async checkAgentCredentialScope(pageId: string) {
      // This route refuses the credential class before looking up any token.
      const response = await app.inject({ method: 'GET', url: `/api/knowledge-base/pages/${pageId}`,
        headers: { authorization: `Bearer ${AGENT_CREDENTIAL_PREFIX}${randomUUID()}` } })
      assert.equal(response.statusCode, 403, response.body)
      assert.equal(response.json().error.code, 'AGENT_CREDENTIAL_OUT_OF_SCOPE')
      return { status: response.statusCode, body: response.body }
    },
    observeRead: (pageId: string) => authenticated('GET', '/api/knowledge-base/pages/' + pageId),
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
    async publish(eventType: string, dedupeKey: string) {
      // The publisher is a different principal from the private trigger's owner.
      await prisma.organizationMember.update({ where: { organizationId_userId: {
        organizationId: scope.organizationId, userId: authorId,
      } }, data: { role: 'admin' } })
      const response = await app.inject({ method: 'POST', url: '/api/events',
        headers: await session(authorId, 'admin'), payload: { eventType, dedupeKey } })
      assert.equal(response.statusCode, 202, response.body)
      return `trigger-event:${scope.organizationId}:${dedupeKey}`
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
