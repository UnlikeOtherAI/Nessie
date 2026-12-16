import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { registerThoughtRoutes } from '../src/routes/thoughts.js'
import type { RouteDeps } from '../src/routes/types.js'

test('agent Thoughts rejects explicit and default audiences wider than the room before capture', async t => {
  const app = Fastify()
  t.after(() => app.close())
  const tenant = { organizationId: randomUUID(), teamId: randomUUID(), projectId: randomUUID() }
  registerThoughtRoutes(app, {
    requireActorContext: () => ({ actor: { actorType: 'agent', actorId: randomUUID() }, actionContext: {}, tenant }),
    thoughtService: { capture: () => assert.fail('capture before review') },
  } as unknown as RouteDeps)
  for (const audienceType of ['team', 'organization', 'project', undefined]) {
    const response = await app.inject({ method: 'POST', url: '/api/v1/agents/thoughts',
      payload: { content: 'A method', audienceType } })
    assert.equal(response.statusCode, 403, response.body)
    assert.match(response.body, /MEMORY_WRITE_DENIED/)
  }
})
