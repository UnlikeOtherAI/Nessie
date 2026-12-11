import assert from 'node:assert/strict'
import { test } from 'node:test'

import { WsEventNameSchema, WsEventSchema, type WsEventNameDisagreement } from '../realtime.js'

test('WsEventSchema accepts message reaction events', () => {
  assert.equal(WsEventNameSchema.parse('message.reaction'), 'message.reaction')

  const parsed = WsEventSchema.parse({
    type: 'event',
    event: 'message.reaction',
    data: {
      messageId: 'message-1',
      userId: '00000000-0000-4000-8000-000000000001',
      emoji: '\u{1F44D}',
    },
    ts: '2026-06-12T23:18:05.656Z',
  })

  assert.equal(parsed.event, 'message.reaction')
})

test('WsEventSchema accepts the revisioned call state events', () => {
  assert.equal(WsEventNameSchema.parse('call.updated'), 'call.updated')
  const parsed = WsEventSchema.parse({
    type: 'event',
    event: 'call.updated',
    data: {
      callId: '00000000-0000-4000-8000-000000000001',
      channelId: '00000000-0000-4000-8000-000000000002',
      meetingUri: 'https://meet.google.com/abc-defg-hij',
      revision: 2,
      status: 'ringing',
    },
    ts: '2026-08-30T12:00:00.000Z',
  })
  assert.equal(parsed.event, 'call.updated')
})

/** `true` while the typed map and the event-name enum list the same names; otherwise a type error below. */
type MapAndEnumAgree = [WsEventNameDisagreement] extends [never] ? true : never

test('the event names, the wire envelopes and the typed map are one list', () => {
  // Runtime: every envelope the wire carries names an event in the enum, and the enum names no other.
  const onTheWire = WsEventSchema.options.map((option) => option.shape.event.value)
  assert.deepEqual([...onTheWire].sort(), [...WsEventNameSchema.options].sort())
  assert.equal(new Set(WsEventNameSchema.options).size, WsEventNameSchema.options.length, 'no name is listed twice')
  // Compile time (this file is typechecked with the package): a name in the enum with no payload in
  // the typed map, or a payload for a name the enum lacks, is a type error on the next line.
  const mapAndEnumAgree: MapAndEnumAgree = true
  assert.equal(mapAndEnumAgree, true)
})

