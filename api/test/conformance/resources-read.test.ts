import assert from 'node:assert/strict'
import test from 'node:test'

import type { FastifyInstance } from 'fastify'
import type { RouteDeps } from '../../src/routes/types.js'
import { registerProjectRoutes } from '../../src/sections/tasks/routes/projects.js'
import { registerTaskRoutes } from '../../src/sections/tasks/routes/tasks.js'
import { registerIterationRoutes } from '../../src/sections/tasks/routes/iterations.js'
import { registerThreadRoutes } from '../../src/sections/messaging/routes/threads.js'
import { registerCommsConnectionRoutes } from '../../src/sections/comms/routes/comms-connections.js'
import { registerWorkflowRoutes } from '../../src/sections/workflows/routes/workflows.js'
import { registerMcpRoutes } from '../../src/sections/integrations/routes/mcp.js'

const mountThreadRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  void app.register(async (scoped) => {
    registerThreadRoutes(scoped, deps)
  }, { prefix: '/api/v1/messaging' })
}
import { IDS, foreignOwner, makeApp, seedTenants } from './harness.js'
import type { RouteDeps } from '../../src/routes/types.js'
import { TenantStore } from './tenant-store.js'

/**
 * Canonical cross-tenant READ conformance across the remaining resource areas.
 * Each case seeds an orgA resource and confirms a legitimate orgB owner cannot
 * read it (empty list, or 404 on the by-id route).
 */

test('projects: list is empty and by-id 404s for a foreign org', async () => {
  const store = new TenantStore()
  seedTenants(store)
  store.seed('project', [{ id: IDS.projectA, organizationId: IDS.orgA, name: 'orgA', slug: 'orga' }])
  const app = makeApp(registerProjectRoutes, store, foreignOwner(), { prefix: '/api/v1/tasks' })

  const list = await app.inject({ method: 'GET', url: '/api/v1/tasks/projects' })
  assert.equal(list.statusCode, 200)
  assert.deepEqual((list.json() as { data: unknown[] }).data, [])

  const byId = await app.inject({ method: 'GET', url: `/api/v1/tasks/projects/${IDS.projectA}` })
  assert.equal(byId.statusCode, 404)
  await app.close()
})

test('tasks: list is empty and by-id 404s for a foreign org', async () => {
  const store = new TenantStore()
  seedTenants(store)
  store.seed('task', [
    {
      id: IDS.taskA,
      organizationId: IDS.orgA,
      projectId: IDS.projectA,
      title: 'orgA task',
      status: 'todo',
      createdAt: new Date('2026-07-01T00:00:00.000Z'),
      updatedAt: new Date('2026-07-01T00:00:00.000Z'),
    },
  ])
  const app = makeApp(registerTaskRoutes, store, foreignOwner(), { prefix: '/api/v1/tasks' })

  const list = await app.inject({ method: 'GET', url: '/api/v1/tasks' })
  assert.equal(list.statusCode, 200)
  assert.deepEqual((list.json() as { data: unknown[] }).data, [])

  const search = await app.inject({ method: 'GET', url: '/api/v1/tasks/search?query=orgA' })
  assert.equal(search.statusCode, 200)
  assert.deepEqual((search.json() as { data: unknown[] }).data, [])

  const byId = await app.inject({ method: 'GET', url: `/api/v1/tasks/${IDS.taskA}` })
  assert.equal(byId.statusCode, 404)
  await app.close()
})

test('iterations: a foreign org cannot list another org project\'s iterations', async () => {
  const store = new TenantStore()
  seedTenants(store)
  store.seed('project', [{ id: IDS.projectA, organizationId: IDS.orgA, name: 'orgA', slug: 'orga' }])
  store.seed('iteration', [{ id: IDS.iterationA, organizationId: IDS.orgA, projectId: IDS.projectA }])
  const app = makeApp(registerIterationRoutes, store, foreignOwner(), { prefix: '/api/v1/tasks' })

  const res = await app.inject({ method: 'GET', url: `/api/v1/tasks/projects/${IDS.projectA}/iterations` })
  assert.equal(res.statusCode, 404)
  await app.close()
})

test('threads: a foreign org cannot read another org channel\'s messages', async () => {
  const store = new TenantStore()
  seedTenants(store)
  store.seed('channel', [
    { id: IDS.channelA, organizationId: IDS.orgA, visibility: 'public', type: 'standard', systemChannelType: null },
  ])
  store.seed('thread', [{ id: IDS.threadA, channelId: IDS.channelA, title: 'General' }])
  const app = makeApp(mountThreadRoutes, store, foreignOwner())

  const res = await app.inject({ method: 'GET', url: `/api/v1/messaging/threads/${IDS.threadA}/messages` })
  assert.equal(res.statusCode, 404)
  await app.close()
})

// Reply threads (#233): every reply-thread surface is gated by the same
// findThreadForUser tenancy check, so a foreign org gets 404 on all of them.
test('threads: a foreign org cannot read or follow another org\'s reply threads', async () => {
  const store = new TenantStore()
  seedTenants(store)
  store.seed('channel', [
    { id: IDS.channelA, organizationId: IDS.orgA, visibility: 'public', type: 'standard', systemChannelType: null },
  ])
  store.seed('thread', [{ id: IDS.threadA, channelId: IDS.channelA, title: 'General' }])
  store.seed('message', [
    { id: IDS.messageA, threadId: IDS.threadA, role: 'user', content: 'orgA root' },
  ])
  const app = makeApp(mountThreadRoutes, store, foreignOwner())

  const listReplies = await app.inject({
    method: 'GET',
    url: `/api/v1/messaging/threads/${IDS.threadA}/messages?rootMessageId=${IDS.messageA}`,
  })
  assert.equal(listReplies.statusCode, 404)

  const single = await app.inject({
    method: 'GET',
    url: `/api/v1/messaging/threads/${IDS.threadA}/messages/${IDS.messageA}`,
  })
  assert.equal(single.statusCode, 404)

  const follow = await app.inject({
    method: 'PUT',
    url: `/api/v1/messaging/threads/${IDS.threadA}/messages/${IDS.messageA}/follow`,
    payload: { following: true },
  })
  assert.equal(follow.statusCode, 404)

  const reply = await app.inject({
    method: 'POST',
    url: `/api/v1/messaging/threads/${IDS.threadA}/messages`,
    payload: { content: 'cross-tenant reply attempt', rootMessageId: IDS.messageA },
  })
  assert.equal(reply.statusCode, 404)
  await app.close()
})

test('comms connections: list is scoped to the caller\'s org + user', async () => {
  const store = new TenantStore()
  seedTenants(store)
  store.seed('commsConnection', [
    {
      id: IDS.connectionA,
      organizationId: IDS.orgA,
      ownerUserId: IDS.userA,
      provider: 'slack',
      status: 'connected',
      createdAt: new Date('2026-07-01T00:00:00.000Z'),
    },
  ])
  const app = makeApp((instance, deps) => {
    void instance.register(async (scoped) => {
      registerCommsConnectionRoutes(scoped, deps)
    }, { prefix: '/api/v1/comms' })
  }, store, foreignOwner())

  const list = await app.inject({ method: 'GET', url: '/api/v1/comms/connections' })
  assert.equal(list.statusCode, 200)
  assert.deepEqual((list.json() as { data: { connections: unknown[] } }).data.connections, [])

  const byId = await app.inject({ method: 'GET', url: `/api/v1/comms/connections/${IDS.connectionA}` })
  assert.equal(byId.statusCode, 404)
  await app.close()
})

test('workflow installations: list is empty for a foreign org', async () => {
  const store = new TenantStore()
  seedTenants(store)
  store.seed('workflowInstallation', [
    { id: IDS.workflowInstallA, organizationId: IDS.orgA, templateId: 'tpl', status: 'active' },
  ])
  const app = makeApp(registerWorkflowRoutes, store, foreignOwner(), { prefix: '/api/v1/workflows' })

  const res = await app.inject({ method: 'GET', url: '/api/v1/workflows/installations' })
  assert.equal(res.statusCode, 200)
  assert.deepEqual((res.json() as { data: unknown[] }).data, [])
  await app.close()
})

test('mcp instances: list is empty for a foreign org', async () => {
  const store = new TenantStore()
  seedTenants(store)
  store.seed('mcpServerInstance', [
    {
      id: IDS.mcpInstanceA,
      organizationId: IDS.orgA,
      scopeType: 'organization',
      scopeId: IDS.orgA,
      status: 'active',
    },
  ])
  // registerMcpRoutes takes a bespoke deps shape (not RouteDeps); the encrypted
  // secret stores are unused by the org-scoped list read, so they stay omitted.
  const app = makeApp(
    (instance, deps: RouteDeps) => {
      void instance.register(async (scoped) => {
        registerMcpRoutes(scoped, {
          prisma: deps.prisma,
          requireActorContext: deps.requireActorContext,
          requireOwner: deps.requireOwner,
        } as unknown as Parameters<typeof registerMcpRoutes>[1])
      }, { prefix: '/api/v1/integrations' })
    },
    store,
    foreignOwner(),
  )

  const res = await app.inject({ method: 'GET', url: '/api/v1/integrations/mcp/instances' })
  assert.equal(res.statusCode, 200)
  assert.deepEqual((res.json() as { data: unknown[] }).data, [])
  await app.close()
})
