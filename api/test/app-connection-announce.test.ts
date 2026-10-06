import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { WsEventSchema } from '@nessie/schemas'
import {
  announceAppConnectionRequest,
  type AppConnectionAnnounceDeps,
} from '../src/services/app-connection-announce.js'

test('connection notifications expose only a pointer on the requesting person lane', async () => {
  const requestId = randomUUID()
  const organizationId = randomUUID()
  const requestedByUserId = randomUUID()
  let published = false
  const prisma = {
    agentAppConnectionRequest: {
      findUnique: async (input: unknown) => {
        assert.deepEqual(input, {
          where: { id: requestId }, select: { organizationId: true, requestedByUserId: true },
        })
        return { organizationId, requestedByUserId }
      },
    },
  } as unknown as AppConnectionAnnounceDeps['prisma']
  await announceAppConnectionRequest({ prisma, realtimeHub: {
    publishWs: async (scopes, input) => {
      assert.deepEqual(scopes, [{ kind: 'user', organizationId, userId: requestedByUserId }])
      assert.deepEqual(input, { event: 'app.connection.updated', data: { requestId } })
      assert.equal(WsEventSchema.safeParse({ ...input, type: 'event', ts: new Date().toISOString() }).success, true)
      published = true
    },
  } }, requestId)
  assert.equal(published, true)
})

test('connection wire schema rejects credentials or provider state in its payload', () => {
  assert.equal(WsEventSchema.safeParse({
    type: 'event', event: 'app.connection.updated', ts: new Date().toISOString(),
    data: { requestId: randomUUID(), clientSecret: 'never-on-wire' },
  }).success, false)
})

test('a removed connection request produces no notification', async () => {
  const prisma = { agentAppConnectionRequest: { findUnique: async () => null } } as unknown as
    AppConnectionAnnounceDeps['prisma']
  await announceAppConnectionRequest({ prisma, realtimeHub: {
    publishWs: async () => { assert.fail('removed request must not publish') },
  } }, randomUUID())
})
