import assert from 'node:assert/strict'
import test from 'node:test'
import { receiverChannels } from '../src/components/features/task-sets/receiver-channels'

test('a batch job offers only the conversations its owner and the receiver agent are both in', () => {
  const channels = [
    { id: 'both', viewerIsMember: true },
    { id: 'owner-only', viewerIsMember: true },
    { id: 'agent-only', viewerIsMember: false },
  ] as never
  const agent = { channelIds: ['both', 'agent-only'] } as never

  assert.deepEqual(receiverChannels(channels, agent).map((channel) => channel.id), ['both'])
  assert.deepEqual(receiverChannels(channels, undefined), [])
})
