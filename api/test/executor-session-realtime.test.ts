import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { RealtimeNotificationPayload, WsEventMessage } from '@nessie/runtime'
import { WsEventSchema, type WsScope } from '@nessie/schemas'

import { createWsNotificationDelivery } from '../src/realtime/notification-delivery.js'

const organizationId = randomUUID()
const teamId = randomUUID()
const otherTeamId = randomUUID()
const ownerId = randomUUID()
const strangerId = randomUUID()

const connection = (userId: string, team: string, received: WsEventMessage[]) => ({
  close: () => undefined, organizationId, teamId: team, userId,
  scopes: [
    { kind: 'user', organizationId, userId } as WsScope,
    { kind: 'team', organizationId, teamId: team } as WsScope,
  ],
  send: (event: WsEventMessage) => { received.push(event) },
})

/**
 * What `publishExecutorSessionChanges` hands `publishWs`, and what a team-bound
 * user scope sends on NOTIFY: the `ws` lane, a `scopes` array, the message.
 */
const notification = (data: unknown): RealtimeNotificationPayload => ({
  kind: 'ws',
  scopes: [{ kind: 'executor_session', organizationId, userId: ownerId, teamId } as WsScope],
  message: { type: 'event', event: 'executor.session.changed', data, ts: new Date().toISOString() },
})

test('a session change reaches its watcher in the team it was addressed to, and nobody else', async () => {
  const { deliverNotification, wsConnections } = createWsNotificationDelivery({
    entitlements: { canAccessTeamEvent: async () => true, canAccessExecutorSessionEvent: async () => true },
  })
  const [owner, ownerElsewhere, stranger] = [[], [], []] as WsEventMessage[][]
  wsConnections.add(connection(ownerId, teamId, owner!))
  wsConnections.add(connection(ownerId, otherTeamId, ownerElsewhere!))
  wsConnections.add(connection(strangerId, teamId, stranger!))
  const data = {
    executorId: randomUUID(), sessionId: randomUUID(), status: 'waiting_for_input',
    pending: { kind: 'secret', count: 1, answerable: true, since: new Date().toISOString() },
    updatedAt: new Date().toISOString(),
  }
  const payload = notification(data)
  assert.equal(WsEventSchema.safeParse(payload.message).success, true, 'the publisher would accept it')
  await deliverNotification(payload)
  assert.equal(owner!.length, 1)
  assert.deepEqual(owner![0]!.data, data)
  assert.equal(ownerElsewhere!.length, 0, 'a socket standing in another team never sees it')
  assert.equal(stranger!.length, 0)
})

test('malformed known session events fail closed and an unknown version cannot crash delivery', async () => {
  const { deliverNotification, wsConnections } = createWsNotificationDelivery({
    entitlements: { canAccessTeamEvent: async () => true, canAccessExecutorSessionEvent: async () => true },
  })
  const owner: WsEventMessage[] = []
  wsConnections.add(connection(ownerId, teamId, owner))
  await deliverNotification(notification('opaque to an older build'))
  await deliverNotification({ ...notification({}), message: { ...notification({}).message,
    event: 'executor.session.changed.v2' } } as never)
  assert.equal(owner.length, 0, 'unsupported or malformed session-scoped events cannot bypass admission')
})

test('session revocation is rechecked per WS and SSE connection with its own proof and session grant', async () => {
  const identity = { subject: 'recipient', organizationId: 'uoa-org', teamId: 'uoa-team', tokenVersion: 1 }
  const executorId = randomUUID()
  const sessionId = randomUUID()
  const data = { executorId, sessionId, status: 'working', pending: null, updatedAt: new Date().toISOString() }
  let granted = true
  let checked = 0
  const { deliverNotification, wsConnections, userSseConnections } = createWsNotificationDelivery({
    entitlements: {
      canAccessTeamEvent: async () => true,
      canAccessExecutorEvent: async () => { throw new Error('a session share never asks for whole-computer access') },
      canAccessExecutorSessionEvent: async (input) => {
        assert.deepEqual(input, { organizationId, userId: ownerId, teamId, executorId, sessionId,
          uoaIdentity: identity })
        checked++
        return granted
      },
    },
  })
  const ws: WsEventMessage[] = []
  const sse: string[] = []
  wsConnections.add({ ...connection(ownerId, teamId, ws), uoaIdentity: identity })
  userSseConnections.add({ kind: 'user', organizationId, userId: ownerId, teamId, uoaIdentity: identity,
    channelIds: new Set(), scopes: [{ kind: 'user', organizationId, userId: ownerId } as WsScope,
      { kind: 'team', organizationId, teamId } as WsScope],
    response: { once: () => undefined, write: frame => { sse.push(frame); return true } },
    hydrating: false, lastEventId: 0n, pending: [],
  })
  await deliverNotification(notification(data))
  assert.equal(ws.length, 1)
  assert.equal(sse.length, 1)
  granted = false
  await deliverNotification(notification(data))
  assert.equal(ws.length, 1, 'a revoked share cannot survive the still-valid team scope')
  assert.equal(sse.length, 1)
  assert.equal(checked, 4, 'no outer positive memo extends session admission')
})

test('a replica without the session authority gate discloses no session metadata', async () => {
  const { deliverNotification, wsConnections } = createWsNotificationDelivery({
    entitlements: { canAccessTeamEvent: async () => true },
  })
  const received: WsEventMessage[] = []
  wsConnections.add(connection(ownerId, teamId, received))
  await deliverNotification(notification({ executorId: randomUUID(), sessionId: randomUUID(), status: 'working',
    pending: null, updatedAt: new Date().toISOString() }))
  assert.deepEqual(received, [])
})
