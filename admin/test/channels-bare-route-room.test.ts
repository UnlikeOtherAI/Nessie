import assert from 'node:assert/strict'
import test from 'node:test'

import type { ChannelRecord } from '../src/lib/api-client'
import { hasNoRoomToShow } from '../src/components/features/channels/workspace/workspace-room'

const channel = { id: 'c1' } as ChannelRecord
const base = { activeChannel: null, channelId: undefined, hasScope: false, isComposeRoute: false }

test('a bare /channels with no resolved channel shows no room (loading, failed or empty list)', () => {
  assert.equal(hasNoRoomToShow(base), true)
  assert.equal(hasNoRoomToShow({ ...base, activeChannel: undefined }), true)
})

test('a bare /channels that resolved the first channel shows its room', () => {
  assert.equal(hasNoRoomToShow({ ...base, activeChannel: channel }), false)
})

test('a channel address, a compose route and a scoped conversation keep their own handling', () => {
  assert.equal(hasNoRoomToShow({ ...base, channelId: 'c1' }), false)
  assert.equal(hasNoRoomToShow({ ...base, isComposeRoute: true }), false)
  assert.equal(hasNoRoomToShow({ ...base, hasScope: true }), false)
})
