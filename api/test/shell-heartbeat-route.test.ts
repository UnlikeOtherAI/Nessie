import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { registerShellHeartbeatRoutes } from '../src/routes/shell-heartbeat.js'
import type { RouteDeps } from '../src/routes/types.js'

const id = '11111111-1111-4111-8111-111111111111'

test('one shell heartbeat preserves activity and push-suppression writes; malformed input writes neither', async () => {
  const app = Fastify()
  let presenceWrites = 0
  let surfaceWrites = 0
  registerShellHeartbeatRoutes(app, {
    prisma: {}, requireActorContext: () => ({ actor: { actorId: id },
      tenant: { organizationId: id }, actionContext: { sessionId: 'session' } }),
    requireUserActor: () => true,
  } as unknown as RouteDeps, {
    recordHeartbeat: async (_prisma, user, organization, active) => {
      assert.equal(user, id)
      assert.equal(organization, id)
      assert.equal(active, true)
      presenceWrites += 1
    },
    recordPushSurfacePresence: async (_prisma, input) => {
      assert.equal(input.userId, id)
      assert.equal(input.sessionId, 'session')
      assert.equal(input.sequence, 123n)
      assert.equal(input.surface, null)
      surfaceWrites += 1
    },
  })
  try {
    const result = await app.inject({ method: 'POST', url: '/api/shell/heartbeat',
      payload: { active: true, clientId: id, sequence: '123', surface: null } })
    assert.equal(result.statusCode, 200)
    assert.equal(presenceWrites, 1)
    assert.equal(surfaceWrites, 1)
    const invalid = await app.inject({ method: 'POST', url: '/api/shell/heartbeat', payload: { active: true } })
    assert.equal(invalid.statusCode, 400)
    assert.equal(presenceWrites, 1)
    assert.equal(surfaceWrites, 1)
  } finally { await app.close() }
})
