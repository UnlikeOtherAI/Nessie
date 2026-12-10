import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import Fastify from 'fastify'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import { registerGlobalAuthHook } from '../../src/lib/global-auth-hook.js'
import { createServerContext } from '../../src/lib/server-context.js'
import { registerChannelRoutes } from '../../src/routes/channels.js'
import { registerThreadRoutes } from '../../src/routes/threads.js'
import type { RouteDeps } from '../../src/routes/types.js'
import { seedDefaultPolicies } from '../../src/services/policy-seed.js'
import { issueRefreshToken } from '../../src/services/refresh-token-issuance.js'

export const channelPolicySignedApi = async (t: TestContext, scope: {
  organizationId: string; projectId: string; teamId: string; insiderId: string; outsiderId: string;
}) => {
  const server = createServerContext()
  await server.prisma.$transaction(tx => seedDefaultPolicies(tx, scope.organizationId, scope.insiderId))
  const app = Fastify()
  t.after(async () => { await app.close(); await server.disconnectPrismaClient() })
  registerGlobalAuthHook(app, server)
  const deps = {
    ...server, personDisplays: createLivePersonDisplayResolver(), sharedModelClient: null,
    realtimeHub: { publishWs: async () => undefined, publishSse: async () => undefined },
  } as unknown as RouteDeps
  app.addHook('preHandler', async (request, reply) => {
    const actor = request.actorContext
    if (!actor) return
    reply.header('x-fixture-actor', actor.actor.actorId)
    reply.header('x-fixture-team', actor.tenant.teamId)
    reply.header('x-fixture-request', actor.actionContext.requestId)
  })
  registerChannelRoutes(app, deps)
  registerThreadRoutes(app, deps)
  const session = async (userId: string) => {
    const sessionInput = {
      userId, organizationId: scope.organizationId, teamId: scope.teamId, projectId: scope.projectId,
      providerId: 'local', providerType: 'local-bootstrap' as const,
    }
    const issued = await server.buildSessionForUser({ ...sessionInput, roles: ['member'] })
    await issueRefreshToken(server.prisma, { ...sessionInput, sessionId: issued.sessionId, ttlSeconds: 3600 })
    return { authorization: `Bearer ${issued.token}` }
  }
  const headers = { manager: await session(scope.insiderId), speaker: await session(scope.outsiderId) }
  return async (role: keyof typeof headers, method: 'GET' | 'POST' | 'PATCH', url: string,
    payload?: Record<string, unknown>) => {
    const response = await app.inject({ method, url, headers: headers[role], ...(payload ? { payload } : {}) })
    const requestId = response.headers['x-fixture-request']
    const principal = response.headers['x-fixture-actor']
    const teamId = response.headers['x-fixture-team']
    assert.equal(typeof requestId, 'string', response.body)
    assert.equal(principal, role === 'manager' ? scope.insiderId : scope.outsiderId)
    assert.equal(teamId, scope.teamId)
    return { method, url, payload, status: response.statusCode, body: response.body, requestId, principal, teamId }
  }
}
