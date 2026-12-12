import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { registerAppsRegistryRoutes } from '../src/routes/apps-registry.js'
import { registerMcpLibraryRoutes } from '../src/routes/mcp/library.js'
import type { RouteDeps } from '../src/routes/types.js'
import type { McpSubRegistrarContext } from '../src/routes/mcp/shared.js'

const actor = { tenant: { organizationId: 'organization' }, actor: { actorId: 'person' } } as AuthorizedActionContext

test('global refresh and status require platform authority even for an organization administrator', async () => {
  const app = Fastify()
  let reads = 0
  registerAppsRegistryRoutes(app, {
    requireActorContext: () => actor,
    requireSuperAdmin: async (_actor, reply) => { reply.code(403).send({ error: 'Forbidden' }); return false },
    prisma: { mcpRegistrySyncRun: { findMany: async () => { reads += 1; return [] } } },
  } as unknown as RouteDeps)
  try {
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/integrations/admin/mcp-registry/sync-status' })).statusCode, 403)
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/integrations/admin/mcp-registry/sync', payload: {} })).statusCode, 403)
    assert.equal(reads, 0)
  } finally { await app.close() }
})

test('status serializes publication watermarks and a partial-page request is refused', async () => {
  const app = Fastify()
  registerAppsRegistryRoutes(app, {
    requireActorContext: () => actor, requireSuperAdmin: async () => true,
    prisma: { mcpRegistrySyncRun: { findMany: async () => [{ feedSequence: 42n, outcome: 'complete' }] } },
  } as unknown as RouteDeps)
  try {
    const status = await app.inject({ method: 'GET', url: '/api/v1/integrations/admin/mcp-registry/sync-status' })
    assert.equal(status.statusCode, 200)
    assert.equal(status.json().data.runs[0].feedSequence, '42')
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/integrations/admin/mcp-registry/sync',
      payload: { maxPages: 1 } })).statusCode, 400)
  } finally { await app.close() }
})

test('library import refuses caller-supplied approval or authorship claims', async () => {
  const app = Fastify()
  registerMcpLibraryRoutes(app, { requireActorContext: () => actor, prisma: {} } as McpSubRegistrarContext)
  try {
    for (const extra of [{ nessieApproved: true }, { madeByNessie: true }]) {
      const response = await app.inject({ method: 'POST', url: '/api/v1/integrations/mcp/library/import', payload: {
        catalogEntryId: '10000000-0000-4000-8000-000000000001', ...extra,
      } })
      assert.equal(response.statusCode, 400)
    }
  } finally { await app.close() }
})
