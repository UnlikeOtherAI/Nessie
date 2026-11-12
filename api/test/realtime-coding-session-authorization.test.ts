import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { WsEventMessage } from '@nessie/runtime'
import { parseOrganizationId, parseTeamId, parseUserId, type WsScope } from '@nessie/schemas'
import { createConnectionHydration } from '../src/realtime/connection-hydration.js'
import { createWsNotificationDelivery } from '../src/realtime/notification-delivery.js'
import type { UserSseConnection } from '../src/realtime/connection-types.js'
import type { DocumentDeliveryIdentity } from '../src/realtime/delivery-entitlements.js'

for (const outcome of ['allowed', 'revoked', 'unavailable', 'missing'] as const) {
  test(`coding-session ${outcome} admission is shared by WS, live SSE, replay and pending delivery`, async () => {
    const organizationId = parseOrganizationId(randomUUID()), userId = parseUserId(randomUUID())
    const teamId = parseTeamId(randomUUID()), executorId = randomUUID(), sessionId = randomUUID()
    const identity = { organizationId, teamId, userId, uoaIdentity: { subject: randomUUID(),
      organizationId: randomUUID(), teamId: randomUUID(), tokenVersion: 3, assuranceCredentialId: randomUUID() } }
    const scopes: WsScope[] = [{ kind: 'user', organizationId, userId, teamId }, { kind: 'team', organizationId, teamId }]
    const written: string[] = [], sent: WsEventMessage[] = []
    let admission = true
    const delivery = createWsNotificationDelivery({ entitlements: {
      canAccessOrganizationEvent: async () => true, canAccessTeamEvent: async () => true,
      ...(outcome === 'missing' ? {} : { canAccessCodingSessionEvent: async (
        input: DocumentDeliveryIdentity & { executorId: string; sessionId: string },
      ) => {
        assert.deepEqual(input, { ...identity, executorId, sessionId })
        if (!admission && outcome === 'unavailable') throw new Error('authority unavailable')
        return admission || outcome === 'allowed'
      } }),
    } })
    const response = { write: (value: string) => { written.push(value); return true },
      once: () => undefined, end: () => undefined }
    const connection: UserSseConnection = { ...identity, kind: 'user', channelIds: new Set(),
      scopes, pending: [], hydrating: false, lastEventId: 0n, response }
    delivery.userSseConnections.add(connection)
    delivery.wsConnections.add({ ...identity, scopes, close: () => undefined, send: message => sent.push(message) })
    const message: WsEventMessage = { type: 'event', event: 'executor.session.changed', ts: new Date().toISOString(),
      data: { executorId, sessionId, status: 'working', pending: null, updatedAt: new Date().toISOString() } }
    await delivery.deliverNotification({ kind: 'ws', scopes, eventId: '1', message })
    assert.equal(written.length, outcome === 'missing' ? 0 : 1)
    assert.equal(sent.length, outcome === 'missing' ? 0 : 1)
    written.length = 0
    sent.length = 0
    admission = false
    const live = delivery.deliverNotification({ kind: 'ws', scopes, eventId: '2', message })
    if (outcome === 'unavailable') await assert.rejects(live, /unavailable/)
    else await live
    const event = { id: 3n, channelId: null, recipientUserId: userId, teamId,
      eventType: message.event, payload: message, createdAt: new Date() }
    connection.pending.push({ ...event, id: 4n, scopes })
    await createConnectionHydration({ ...delivery, transport: {
      listThreadEvents: async () => [], listRealtimeEventsAfter: async () => ({ events: [event], truncated: false }),
    } }).resyncRegisteredConnections()
    assert.equal(written.length, outcome === 'allowed' ? 3 : 0)
    assert.equal(sent.length, outcome === 'allowed' ? 1 : 0)
  })
}

test('coding-session malformed and extra-field payloads never reach resource admission', async () => {
  const organizationId = parseOrganizationId(randomUUID()), userId = parseUserId(randomUUID())
  const scopes: WsScope[] = [{ kind: 'user', organizationId, userId }]
  let admitted = 0, sent = 0
  const delivery = createWsNotificationDelivery({ entitlements: {
    canAccessCodingSessionEvent: async () => { admitted++; return true },
  } })
  delivery.wsConnections.add({ organizationId, userId, scopes, close: () => undefined, send: () => { sent++ } })
  for (const data of [{}, { executorId: randomUUID(), sessionId: randomUUID(), status: 'working',
    pending: null, updatedAt: new Date().toISOString(), content: 'UNEXPECTED_PRIVATE_CONTENT' }]) {
    await delivery.deliverNotification({ kind: 'ws', scopes, message: {
      type: 'event', event: 'executor.session.changed', ts: new Date().toISOString(), data,
    } })
  }
  assert.equal(admitted, 0)
  assert.equal(sent, 0)
})
