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
  scopes: [{ kind: 'user', organizationId, userId: ownerId, teamId } as WsScope],
  message: { type: 'event', event: 'executor.session.changed', data, ts: new Date().toISOString() },
})

test('a session change needs both its addressed team and current resource admission', async () => {
  let entitled = true
  const { deliverNotification, wsConnections } = createWsNotificationDelivery({
    entitlements: { canAccessTeamEvent: async () => true,
      canAccessCodingSessionEvent: async input => {
        assert.equal(input.userId, ownerId)
        assert.equal(input.teamId, teamId)
        return entitled
      } },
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
  entitled = false
  await deliverNotification(payload)
  assert.equal(owner!.length, 1, 'an addressed recipient whose resource grant was revoked gets nothing')
})

test('malformed and unknown session events fail closed without throwing', async () => {
  let admissionCalls = 0
  const { deliverNotification, wsConnections } = createWsNotificationDelivery({
    entitlements: { canAccessTeamEvent: async () => true,
      canAccessCodingSessionEvent: async () => { admissionCalls++; return true } },
  })
  const owner: WsEventMessage[] = []
  wsConnections.add(connection(ownerId, teamId, owner))
  await deliverNotification(notification('opaque to an older build'))
  await deliverNotification({ ...notification({}), message: { ...notification({}).message,
    event: 'executor.session.changed.v2' } } as never)
  assert.equal(owner.length, 0, 'a recipient address never substitutes for a validated resource event')
  assert.equal(admissionCalls, 0)
})
