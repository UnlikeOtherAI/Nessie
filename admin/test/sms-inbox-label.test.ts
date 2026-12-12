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

test('a webhook message is named by its webhook, never by the person reading it', () => {
  const message = { role: 'user', userId: null, agentId: null,
    metadata: { channelWebhook: { webhookId: '00000000-0000-4000-8000-0000000000a1', name: 'Sentry' } },
  } as unknown as ThreadMessageRecord
  assert.equal(getDisplayName(message, 'Reader', null), 'Sentry')
  // A person's own message carrying the same metadata stays theirs.
  assert.equal(getDisplayName({ ...message, userId: 'person', author: {
    id: 'person', displayName: 'Ada',
  } } as ThreadMessageRecord, 'Reader', null), 'Ada')
})
