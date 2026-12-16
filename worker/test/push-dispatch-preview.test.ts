import assert from 'node:assert/strict'
import test from 'node:test'

import { handlePushDispatch } from '../src/control/push-dispatch.js'
import {
  ENCRYPTION_KEY_RING,
  apnsCred,
  apnsSecret,
  makeFakePrisma,
  member,
  payload,
  recordingSenders,
  type FakeState,
} from './push-dispatch-test-support.js'

test('message previews default on and may be hidden for one recipient', async () => {
  const state: FakeState = {
    message: { content: 'Here is the requested update.', agent: null, agentId: null, basisScopes: [], user: null },
    channel: { label: 'General' },
    creds: [apnsCred()],
    deleted: [],
    members: [member('u2'), member('u3')],
    secrets: [apnsSecret()],
    tokens: [
      { id: 't2', userId: 'u2', token: 'tok-u2', platform: 'ios' },
      { id: 't3', userId: 'u3', token: 'tok-u3', platform: 'ios' },
    ],
    users: [
      { id: 'u2', preferences: null },
      { id: 'u3', preferences: { pushShowMessagePreviews: false } },
    ],
  }
  const { apnsCalls, apnsPayloads, senders } = recordingSenders()
  await handlePushDispatch(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload({ contentSnippet: 'Here is the requested update.' }),
  )
  const bodies = new Map(apnsCalls.map((call, index) => [call.token, apnsPayloads[index]?.body]))
  assert.equal(bodies.get('tok-u2'), 'Here is the requested update.')
  assert.equal(bodies.get('tok-u3'), 'New message')
})

test('a preview opt-out keeps a protected agent summary generic', async () => {
  const state: FakeState = {
    channel: { label: 'General' },
    creds: [apnsCred()],
    deleted: [],
    members: [member('asking-user')],
    message: {
      agent: { name: 'Smith' }, agentId: 'agent-1',
      basisScopes: [{ scopeId: 'channel-1', scopeType: 'channel' }],
      content: 'Private answer', metadata: { notificationSummary: 'Private summary' }, user: null,
    },
    secrets: [apnsSecret()],
    tokens: [{ id: 't1', userId: 'asking-user', token: 'tok-asking', platform: 'ios' }],
    users: [{ id: 'asking-user', preferences: { pushShowMessagePreviews: false } }],
  }
  const { apnsPayloads, senders } = recordingSenders()
  await handlePushDispatch(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload({ authorUserId: undefined, contentVisibility: 'generic',
      interactiveReply: true, recipientUserIds: ['asking-user'] }),
  )
  assert.equal(apnsPayloads[0]?.body, 'An agent reply is ready.')
})

test('a private return never restores a preview and honours a later mute or departure', async () => {
  for (const status of ['eligible', 'muted', 'removed']) {
    const state: FakeState = {
      channel: { label: 'Research' }, creds: [apnsCred()], deleted: [], secrets: [apnsSecret()],
      members: status === 'removed' ? [] : [member('requester', status === 'muted')],
      message: { agent: { name: 'CTO' }, agentId: 'agent-1', user: null,
        basisScopes: [{ scopeId: 'channel-1', scopeType: 'channel' }],
        content: 'Private evidence', metadata: { notificationSummary: 'Private summary' } },
      tokens: [{ id: 't1', userId: 'requester', token: 'tok-asking', platform: 'ios' }],
    }
    const { apnsPayloads, senders } = recordingSenders()
    await handlePushDispatch({ prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
      payload({ authorUserId: undefined, contentVisibility: 'generic', genericBody: 'An agent reply is ready.',
        interactiveReply: true, contentSnippet: '', mentionUserIds: [], recipientUserIds: ['requester'] }))
    assert.deepEqual(apnsPayloads.map(item => item.body), status === 'eligible' ? ['An agent reply is ready.'] : [])
    assert.ok(!JSON.stringify(apnsPayloads).includes('Private'))
  }
})

test('a deleted agent reply does not send its queued preview', async () => {
  const state: FakeState = {
    channel: { label: 'General' },
    creds: [apnsCred()],
    deleted: [],
    members: [member('asking-user')],
    message: {
      agent: { name: 'Smith' }, agentId: 'agent-1',
      basisScopes: [], content: 'Deleted answer', deletedAt: new Date(), user: null,
    },
    secrets: [apnsSecret()],
    tokens: [{ id: 't1', userId: 'asking-user', token: 'tok-asking', platform: 'ios' }],
  }
  const { apnsCalls, senders } = recordingSenders()
  await handlePushDispatch(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload({ authorUserId: undefined, contentVisibility: 'generic',
      recipientUserIds: ['asking-user'] }),
  )
  assert.equal(apnsCalls.length, 0)
})

test('previews a protected reply only when its requester still has access', async () => {
  const content = 'The private source has confirmed the result we discussed yesterday. It says the answer is 42 and lists each step of the calculation.'
  const state: FakeState = {
    channel: { label: 'General' },
    creds: [apnsCred()],
    deleted: [],
    members: [member('asking-user')],
    message: {
      agent: { name: 'Smith' },
      agentId: 'agent-1',
      content,
      metadata: { notificationSummary: 'The answer is 42.' },
      basisScopes: [{ scopeId: 'channel-1', scopeType: 'channel' }],
      user: null,
    },
    secrets: [apnsSecret()],
    tokens: [{ id: 'asking-token', userId: 'asking-user', token: 'tok-asking', platform: 'ios' }],
  }
  const { senders, apnsCalls, apnsPayloads } = recordingSenders()

  await handlePushDispatch(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload({
      authorName: 'Stale agent label',
      authorUserId: undefined,
      contentSnippet: 'Stale queued text must not reach the lock screen.',
      contentVisibility: 'generic',
      interactiveReply: true,
      mentionUserIds: [],
      recipientUserIds: ['asking-user'],
    }),
  )

  assert.deepEqual(apnsCalls.map((target) => target.token), ['tok-asking'])
  assert.equal(apnsPayloads[0]?.title, 'Smith')
  assert.equal(apnsPayloads[0]?.subtitle, '# General')
  assert.equal(apnsPayloads[0]?.body, 'The answer is 42.')

  assert.ok(state.message)
  state.message.editedAt = new Date()
  await handlePushDispatch(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload({ authorUserId: undefined, interactiveReply: true, recipientUserIds: ['asking-user'] }),
  )
  assert.equal(apnsPayloads[1]?.body, content)
})

for (const sender of ['agent', 'person'] as const) {
  test(`a direct message shows a matching ${sender} name once`, async () => {
    const name = sender === 'agent' ? 'Sales Director' : 'Ada'
    const { apnsPayloads, senders } = recordingSenders()
    const prisma = makeFakePrisma({
      channel: { label: name, type: 'dm' },
      members: [member('u2')],
      users: [{ id: 'u2', preferences: null }, { id: 'author-1', preferences: null, displayName: name }],
      message: {
        agent: sender === 'agent' ? { name } : null,
        agentId: sender === 'agent' ? 'agent-1' : null,
        user: sender === 'person' ? { id: 'author-1', displayName: name } : null,
        content: 'Your review is ready.',
        basisScopes: [],
      },
      creds: [apnsCred()], secrets: [apnsSecret()], deleted: [],
      tokens: [{ id: 't2', userId: 'u2', token: 'tok-u2', platform: 'ios' }],
    })
    await handlePushDispatch({ prisma, encryptionKeyRing: ENCRYPTION_KEY_RING, senders }, payload())
    assert.equal(apnsPayloads.length, 1)
    assert.equal(apnsPayloads[0]?.title, name)
    assert.equal(apnsPayloads[0]?.subtitle, undefined)
    assert.equal(apnsPayloads[0]?.body, 'Your review is ready.')
  })
}

test('a direct message is named without a channel mark and previews words, not Markdown', async () => {
  const state: FakeState = {
    message: { content: 'Created the test person **"Nessie agent check"**. Record id: `f7c7`',
      agent: null, agentId: null, basisScopes: [], user: null },
    channel: { label: 'Personal Assistant', systemChannelType: 'personal_assistant', type: 'dm' },
    creds: [apnsCred()],
    deleted: [],
    members: [member('u2')],
    secrets: [apnsSecret()],
    tokens: [{ id: 't2', userId: 'u2', token: 'tok-u2', platform: 'ios' }],
    users: [{ id: 'u2', preferences: null }],
  }
  const { apnsPayloads, senders } = recordingSenders()
  await handlePushDispatch(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload({ contentSnippet: 'Created the test person **"Nessie agent check"**. Record id: `f7c7`' }),
  )
  assert.equal(apnsPayloads[0]?.subtitle, 'Personal Assistant')
  assert.equal(apnsPayloads[0]?.body, 'Created the test person "Nessie agent check". Record id: f7c7')
})


for (const [content, metadata] of [
  ['local_receipt_missing', { agentFailureNotice: { key: 'local_receipt_missing' } }],
  ['paused', { runStop: { notice: { version: 1, key: 'paused', partial: false, continuable: true } } }],
] as const) {
test(`a keyed ${content} stays generic after an entitled recipient rereads its persisted metadata`, async () => {
  const state: FakeState = {
    channel: { label: 'General' }, creds: [apnsCred()], deleted: [],
    members: [member('asking-user')], secrets: [apnsSecret()],
    message: {
      agent: { name: 'Smith' }, agentId: 'agent-1', basisScopes: [], user: null,
      content, metadata,
    },
    tokens: [{ id: 't1', userId: 'asking-user', token: 'tok-asking', platform: 'ios' }],
    users: [{ id: 'asking-user', preferences: null }],
  }
  const { apnsPayloads, senders } = recordingSenders()
  await handlePushDispatch(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload({ authorUserId: undefined, contentVisibility: 'generic',
      contentSnippet: content, recipientUserIds: ['asking-user'] }),
  )
  assert.equal(apnsPayloads[0]?.body, 'An agent reply is ready.')
})
}
