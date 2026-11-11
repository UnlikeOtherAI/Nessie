import assert from 'node:assert/strict'
import test from 'node:test'
import { getDisplayName } from '../src/components/features/channels/channel-feed.js'
import type { ThreadMessageRecord } from '../src/lib/api-client.js'

test('passive SMS labels show the provider sender without attributing it to the owner', () => {
  const message = { role: 'user', userId: null, agentId: null,
    metadata: { personalSmsPassive: true, personalSmsSenderAddress: 'Apple' } } as ThreadMessageRecord
  assert.equal(getDisplayName(message, 'Number owner', null), 'Apple')
  assert.equal(getDisplayName({ ...message, userId: 'owner', author: {
    id: 'owner', displayName: 'Number owner',
  } } as ThreadMessageRecord, 'Number owner', null), 'Number owner')
})

test('passive iMessage labels show the sender address without attributing it to the owner', () => {
  const message = { role: 'user', userId: null, agentId: null,
    metadata: { personalIMessagePassive: true, personalIMessageSenderAddress: '+447700900001' } } as ThreadMessageRecord
  assert.equal(getDisplayName(message, 'Mac owner', null), '+447700900001')
})
