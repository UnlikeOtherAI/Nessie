import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { registerMcpCatalogRoutes } from '../src/routes/mcp/catalog.js'

test('custom transport route accepts a method only, never a credential destination', async () => {
  const app = Fastify()
  const actor = {
    tenant: { organizationId: '11111111-1111-4111-8111-111111111111' },
    actor: { actorId: '22222222-2222-4222-8222-222222222222', actorType: 'user', roles: [] },
  } as unknown as AuthorizedActionContext
  registerMcpCatalogRoutes(app, {
    requireActorContext: () => actor,
  } as unknown as Parameters<typeof registerMcpCatalogRoutes>[1])
  try {
    for (const payload of [
      { transport: 'http', url: 'https://different.example/mcp' },
      { transport: 'ws' },
    ]) {
      const response = await app.inject({
        method: 'PATCH',
        url: '/api/v1/integrations/mcp/catalog/33333333-3333-4333-8333-333333333333/transport',
        payload,
      })
      assert.equal(response.statusCode, 400)
      assert.equal(response.json().error.code, 'VALIDATION_ERROR')
    }
  } finally {
    await app.close()
  }
})
