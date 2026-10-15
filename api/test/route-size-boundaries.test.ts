import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { registerAgentRoutes } from '../src/routes/agents.js'
import { registerDashboardRoutes } from '../src/routes/dashboards.js'
import { registerKnowledgeBaseRoutes } from '../src/routes/knowledge-base.js'
import type { RouteDeps } from '../src/routes/types.js'

const routes = [
  ['GET', '/api/agents/paused-private-count'],
  ['POST', '/api/agents'],
  ['PUT', '/api/agents/:agentId'],
  ['PATCH', '/api/agents/:agentId/avatar'],
  ['POST', '/api/agents/:agentId/avatar/generate'],
  ['POST', '/api/agents/:agentId/bindings'],
  ['DELETE', '/api/agents/:agentId/bindings/:channelId'],
  ['POST', '/api/agents/:agentId/clone'],
  ['GET', '/api/agents/:agentId/status'],
  ['GET', '/api/agents/:agentId/availability'],
  ['GET', '/api/agents/:agentId/activity'],
  ['GET', '/api/agents/:agentId/run-failures'],
  ['GET', '/api/agents/:agentId/messages'],
  ['GET', '/api/agents/:agentId/children'],
  ['GET', '/api/agents/:agentId/runs/:runId/tools'],
  ['GET', '/api/dashboards'],
  ['POST', '/api/dashboards'],
  ['GET', '/api/dashboards/:id'],
  ['POST', '/api/dashboards/:id/conversation'],
  ['DELETE', '/api/dashboards/:id'],
  ['GET', '/api/dashboards/:id/triggers'],
  ['PUT', '/api/dashboards/:id/layout'],
  ['GET', '/api/dashboards/:id/source-notes'],
  ['POST', '/api/dashboards/:id/deltas'],
  ['POST', '/api/dashboards/:id/widgets'],
  ['PUT', '/api/dashboard-widgets/:id'],
  ['DELETE', '/api/dashboard-widgets/:id'],
  ['PUT', '/api/dashboard-widgets/:id/lock'],
  ['GET', '/api/dashboard-widgets/:id/data'],
  ['POST', '/api/dashboard-widgets/:id/refresh'],
  ['GET', '/api/dashboard-sources'],
  ['POST', '/api/dashboard-sources'],
  ['POST', '/api/dashboard-sources/import'],
  ['POST', '/api/dashboard-sources/probe'],
  ['PUT', '/api/dashboard-sources/:id/credential'],
  ['POST', '/api/dashboard-widgets/:id/freeze'],
  ['POST', '/api/dashboard-embeds'],
  ['GET', '/api/dashboard-embeds/:id'],
  ['GET', '/api/dashboards/:id/grants'],
  ['POST', '/api/dashboards/:id/grants'],
  ['DELETE', '/api/dashboard-grants/:id'],
  ['GET', '/api/dashboards/:id/versions'],
  ['GET', '/api/knowledge-base/spaces'],
  ['POST', '/api/knowledge-base/spaces'],
  ['GET', '/api/knowledge-base/spaces/:spaceId'],
  ['PATCH', '/api/knowledge-base/spaces/:spaceId'],
  ['DELETE', '/api/knowledge-base/spaces/:spaceId'],
  ['GET', '/api/knowledge-base/spaces/:spaceId/pages'],
  ['POST', '/api/knowledge-base/search'],
  ['GET', '/api/knowledge-base/pages/:pageId'],
  ['PATCH', '/api/knowledge-base/pages/:pageId'],
  ['DELETE', '/api/knowledge-base/pages/:pageId'],
  ['POST', '/api/knowledge-base/pages/:pageId/publish'],
  ['POST', '/api/knowledge-base/pages/:pageId/move'],
  ['GET', '/api/knowledge-base/pages/:pageId/versions'],
  ['POST', '/api/knowledge-base/pages/:pageId/versions/:versionId/restore'],
] as const

test('responsibility registrars retain every owned endpoint and deny before database access', async (t) => {
  const app = Fastify()
  t.after(() => app.close())
  const deps = {
    config: { model: {} },
    prisma: new Proxy({}, { get() { throw new Error('Unauthenticated registration must not read the database') } }),
    fileService: {}, egressPolicy: { deniedOrigins: [] }, credentials: {},
    requireActorContext: (_request: unknown, reply: import('fastify').FastifyReply) => {
      reply.code(401).send({ error: { code: 'AUTH_REQUIRED' } })
      return null
    },
  } as unknown as RouteDeps & Parameters<typeof registerDashboardRoutes>[1]
  registerAgentRoutes(app, deps)
  registerDashboardRoutes(app, deps)
  registerKnowledgeBaseRoutes(app, deps)
  await app.ready()
  for (const [method, url] of routes) {
    assert.ok(app.hasRoute({ method, url }), method + ' ' + url + ' must remain registered')
    const concrete = url.replace(/:[A-Za-z]+/g, '00000000-0000-4000-8000-000000000001')
    const response = await app.inject({ method, url: concrete })
    assert.equal(response.statusCode, 401, method + ' ' + url + ': ' + response.body)
  }
})
