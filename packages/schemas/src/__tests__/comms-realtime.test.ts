import assert from 'node:assert/strict'
import test from 'node:test'
import { CommsOutboxUpdatedEventSchema, CommsUpdatedEventSchema } from '../comms-realtime.js'
import { WsEventSchema } from '../realtime-ws.js'

test('Clients realtime accepts identifiers and refuses message content', () => {
  const data = { endpointId: '11111111-1111-4111-8111-111111111111',
    conversationId: '22222222-2222-4222-8222-222222222222' }
  assert.equal(WsEventSchema.safeParse({ type: 'event', event: 'comms.updated', data,
    ts: '2026-10-14T09:00:00.000Z' }).success, true)
  assert.equal(CommsUpdatedEventSchema.safeParse({ ...data, body: 'Ahoj' }).success, false)
})

test('Outbox realtime event stays content-free and validates actions', () => {
  const data = { itemId: '33333333-3333-4333-8333-333333333333', action: 'sent' as const }
  assert.equal(WsEventSchema.safeParse({ type: 'event', event: 'comms.outbox.updated', data,
    ts: '2026-12-22T00:00:00.000Z' }).success, true)
  assert.equal(CommsOutboxUpdatedEventSchema.safeParse({ ...data, subject: 'Secret' }).success, false)
})
