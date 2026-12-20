import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import Fastify from 'fastify'

import { registerThreadReminderRoutes } from '../src/routes/thread-reminders.js'
import type { RouteDeps } from '../src/routes/types.js'

const organizationId = '00000000-0000-4000-8000-000000000011'
const teamId = '00000000-0000-4000-8000-000000000012'
const userId = '00000000-0000-4000-8000-000000000013'
const peerUserId = '00000000-0000-4000-8000-000000000014'
const threadId = '00000000-0000-4000-8000-000000000015'

const actorContext: AuthorizedActionContext = {
  actionContext: { requestId: 'request-thread-reminders' },
  actor: { actorId: userId, actorType: 'user', roles: ['member'] },
  tenant: { organizationId, teamId },
} as unknown as AuthorizedActionContext

const makeApp = (threadRow: { startedByUserId: string | null; channel: { type: 'dm' | 'standard' } } | null) => {
  const prisma = {
    thread: {
      findFirst: async () => threadRow,
    },
    agentReminder: {
      findMany: async () => [],
    },
  } as unknown as PrismaClient

  const app = Fastify()
  registerThreadReminderRoutes(app, {
    prisma,
    requireActorContext: () => actorContext,
    requireUserActor: () => true,
  } as unknown as RouteDeps)
  return app
}

test('GET /reminders returns 200 on a DM default thread whose startedByUserId is null', async (t) => {
  const app = makeApp({ startedByUserId: null, channel: { type: 'dm' } })
  t.after(() => app.close())

  const response = await app.inject({
    method: 'GET',
    url: `/api/v1/messaging/threads/${threadId}/reminders`,
  })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), { data: { reminders: [], nextCursor: null } })
})

test('GET /reminders returns 200 for the author of a DM thread and 404 for another DM member', async (t) => {
  const ownApp = makeApp({ startedByUserId: userId, channel: { type: 'dm' } })
  const peerApp = makeApp({ startedByUserId: peerUserId, channel: { type: 'dm' } })
  t.after(async () => {
    await ownApp.close()
    await peerApp.close()
  })

  const ownResponse = await ownApp.inject({
    method: 'GET',
    url: `/api/v1/messaging/threads/${threadId}/reminders`,
  })
  assert.equal(ownResponse.statusCode, 200)
  assert.deepEqual(ownResponse.json(), { data: { reminders: [], nextCursor: null } })

  const peerResponse = await peerApp.inject({
    method: 'GET',
    url: `/api/v1/messaging/threads/${threadId}/reminders`,
  })
  assert.equal(peerResponse.statusCode, 404)
})
