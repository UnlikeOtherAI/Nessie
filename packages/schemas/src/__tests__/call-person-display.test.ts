import assert from 'node:assert/strict'
import test from 'node:test'
import { CallIncomingEventSchema } from '../realtime-ws-payloads.js'

test('nullable incoming caller presentation retains stable call/channel/person and action facts', () => {
  const event = {
    callId: '10000000-0000-4000-8000-000000000001',
    channelId: '10000000-0000-4000-8000-000000000002', channelName: 'Direct Message',
    caller: { id: '10000000-0000-4000-8000-000000000003', displayName: null, avatarUrl: null },
    meetingUri: 'https://meet.example.test/original-room', expiresAt: '2026-10-15T12:00:00.000Z', revision: 7,
  }
  assert.deepEqual(CallIncomingEventSchema.parse(event), event)
  assert.equal(CallIncomingEventSchema.parse({ ...event,
    caller: { ...event.caller, displayName: 'Přejmenovaný člověk' } }).caller.displayName, 'Přejmenovaný člověk')
})
