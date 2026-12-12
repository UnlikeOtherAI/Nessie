import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify, { type FastifyReply } from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { registerAgentRoutes } from '../src/routes/agents.js'
import { registerDashboardRoutes } from '../src/routes/dashboards.js'
import { createDashboardRouteContext, type DashboardRouteDeps } from '../src/routes/dashboard-route-context.js'
import type { RouteDeps } from '../src/routes/types.js'

// Current baseline: 15 agent and 28 dashboard handlers, no Documents replay.
const routes = [
  ['GET', '/api/v1/agents/paused-private-count'],
  ['POST', '/api/v1/agents'],
  ['PUT', '/api/v1/agents/:agentId'],
  ['PATCH', '/api/v1/agents/:agentId/avatar'],
  ['POST', '/api/v1/agents/:agentId/avatar/generate'],
  ['POST', '/api/v1/agents/:agentId/bindings'],
  ['DELETE', '/api/v1/agents/:agentId/bindings/:channelId'],
  ['POST', '/api/v1/agents/:agentId/clone'],
  ['GET', '/api/v1/agents/:agentId/status'],
  ['GET', '/api/v1/agents/:agentId/availability'],
  ['GET', '/api/v1/agents/:agentId/activity'],
  ['GET', '/api/v1/agents/:agentId/run-failures'],
  ['GET', '/api/v1/agents/:agentId/messages'],
  ['GET', '/api/v1/agents/:agentId/children'],
  ['GET', '/api/v1/agents/:agentId/runs/:runId/tools'],
  ['GET', '/api/v1/integrations/dashboards'],
  ['POST', '/api/v1/integrations/dashboards'],
  ['GET', '/api/v1/integrations/dashboards/:id'],
  ['POST', '/api/v1/integrations/dashboards/:id/conversation'],
  ['DELETE', '/api/v1/integrations/dashboards/:id'],
  ['GET', '/api/v1/integrations/dashboards/:id/triggers'],
  ['PUT', '/api/v1/integrations/dashboards/:id/layout'],
  ['POST', '/api/v1/integrations/dashboards/:id/versions'],
  ['GET', '/api/v1/integrations/dashboards/:id/source-notes'],
  ['POST', '/api/v1/integrations/dashboards/:id/deltas'],
  ['POST', '/api/v1/integrations/dashboards/:id/widgets'],
  ['PUT', '/api/v1/integrations/dashboard-widgets/:id'],
  ['DELETE', '/api/v1/integrations/dashboard-widgets/:id'],
  ['PUT', '/api/v1/integrations/dashboard-widgets/:id/lock'],
  ['GET', '/api/v1/integrations/dashboard-widgets/:id/data'],
  ['POST', '/api/v1/integrations/dashboard-widgets/:id/refresh'],
  ['GET', '/api/v1/integrations/dashboard-sources'],
  ['POST', '/api/v1/integrations/dashboard-sources'],
  ['POST', '/api/v1/integrations/dashboard-sources/import'],
  ['POST', '/api/v1/integrations/dashboard-sources/probe'],
  ['PUT', '/api/v1/integrations/dashboard-sources/:id/credential'],
  ['POST', '/api/v1/integrations/dashboard-widgets/:id/freeze'],
  ['POST', '/api/v1/integrations/dashboard-embeds'],
  ['GET', '/api/v1/integrations/dashboard-embeds/:id'],
  ['GET', '/api/v1/integrations/dashboards/:id/grants'],
  ['POST', '/api/v1/integrations/dashboards/:id/grants'],
  ['DELETE', '/api/v1/integrations/dashboard-grants/:id'],
  ['GET', '/api/v1/integrations/dashboards/:id/versions'],
] as const

test('extracted registrars retain all 43 endpoints and refuse unauthenticated reads before database access', async (t) => {
  const app = Fastify()
  t.after(() => app.close())
  const deps = {
    config: { model: {} },
    prisma: new Proxy({}, { get() { throw new Error('Unauthenticated route must not read the database') } }),
    fileService: {}, egressPolicy: { deniedOrigins: [] }, credentials: {},
    requireActorContext: (_request: unknown, reply: FastifyReply) => {
      reply.code(401).send({ error: { code: 'AUTH_REQUIRED' } })
      return null
    },
  } as unknown as RouteDeps & DashboardRouteDeps
  registerAgentRoutes(app, deps)
  registerDashboardRoutes(app, deps)
  await app.ready()
  assert.equal(routes.length, 43)
  for (const [method, url] of routes) {
    assert.ok(app.hasRoute({ method, url }), method + ' ' + url + ' must remain registered')
    const concrete = url.replace(/:[A-Za-z]+/g, '00000000-0000-4000-8000-000000000001')
    const response = await app.inject({ method, url: concrete })
    assert.equal(response.statusCode, 401, method + ' ' + url + ': ' + response.body)
  }
})

test('dashboard context retains admitted role and selected team per request and rechecks membership', async () => {
  const organizationId = '00000000-0000-4000-8000-000000000001'
  const userId = '00000000-0000-4000-8000-000000000002'
  const teams = ['00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000004'] as const
  let actorContext: AuthorizedActionContext = { actor: { actorId: userId, actorType: 'user', roles: ['member'] },
    tenant: { organizationId, teamId: teams[0] }, actionContext: { requestId: 'dashboard-context' } }
  let active = true, reads = 0, status = 0
  const reply = { code: (value: number) => { status = value; return reply }, send: () => reply }
  const deps = {
    prisma: { organization: { findUnique: async () => ({ externalOrgId: null }) },
      user: { findUnique: async () => ({ uoaSub: null }) },
      organizationMember: { findFirst: async (input: { where: unknown }) => {
      reads += 1
      assert.deepEqual(input.where, { organizationId, userId, deactivatedAt: null })
      return active ? { role: 'owner' } : null
    } } },
    requireActorContext: () => actorContext,
    requireUserActor: () => true,
  } as unknown as DashboardRouteDeps
  const shared = createDashboardRouteContext(deps)
  const first = await shared.contextFor({}, reply as never)
  assert.ok(first)
  assert.equal(first.actor.role, 'owner', 'local membership is the role authority for an unbound organisation')
  assert.equal(first.membership.selectedTeamId, teams[0])
  assert.equal(first.prisma, deps.prisma)
  actorContext = { ...actorContext, actor: { ...actorContext.actor, roles: ['owner'] },
    tenant: { organizationId, teamId: teams[1] } }
  const second = await shared.contextFor({}, reply as never)
  assert.ok(second)
  assert.notEqual(first, second, 'each call admits its own actor through the shared request adapter')
  assert.equal(second.actor.role, 'owner')
  assert.equal(second.membership.selectedTeamId, teams[1])
  assert.ok(second.membership.forTransaction)
  assert.equal(second.membership.forTransaction(deps.prisma).selectedTeamId, teams[1])
  active = false
  assert.equal(await shared.contextFor({}, reply as never), null)
  assert.equal(status, 403)
  assert.equal(reads, 3)
})
