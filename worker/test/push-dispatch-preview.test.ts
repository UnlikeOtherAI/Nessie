import assert from 'node:assert/strict'
import test from 'node:test'

import { installOriginalAuthorityEnvironment } from '../src/run/original-authority.test-support.js'
import {
  ENCRYPTION_KEY_RING,
  type FakeState,
  handlePushDispatchWithOriginalAuthority,
  installPushRecipientRelay,
  PUSH_TEST_CHANNEL_ID,
  PUSH_TEST_USER_2_ID,
  PUSH_TEST_USER_3_ID,
  PUSH_TEST_ASKING_USER_ID,
  apnsCred,
  apnsSecret,
  makeFakePrisma,
  member,
  payload,
  recordingSenders,
} from './push-dispatch-test-support.js'

const USER_2_ID = PUSH_TEST_USER_2_ID
const USER_3_ID = PUSH_TEST_USER_3_ID
const ASKING_USER_ID = PUSH_TEST_ASKING_USER_ID

installOriginalAuthorityEnvironment()
installPushRecipientRelay()

test('message previews default on and may be hidden for one recipient', async () => {
  const state: FakeState = {
    channel: { label: 'General' },
    creds: [apnsCred()],
    deleted: [],
    members: [member(USER_2_ID), member(USER_3_ID)],
    secrets: [apnsSecret()],
    tokens: [
      { id: 't2', userId: USER_2_ID, token: 'tok-u2', platform: 'ios' },
      { id: 't3', userId: USER_3_ID, token: 'tok-u3', platform: 'ios' },
    ],
    users: [
      { id: USER_2_ID, preferences: null },
      { id: USER_3_ID, preferences: { pushShowMessagePreviews: false } },
    ],
  }
  const { apnsCalls, apnsPayloads, senders } = recordingSenders()
  await handlePushDispatchWithOriginalAuthority(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload({ contentSnippet: 'Here is the requested update.' }),
  )
  const bodies = new Map(apnsCalls.map((call, index) => [call.token, apnsPayloads[index]?.body]))
  assert.equal(bodies.get('tok-u2'), 'Here is the requested update.')
  assert.equal(bodies.get('tok-u3'), 'New message')
})

test('a preview opt-out keeps a protected agent reply generic', async () => {
  const state: FakeState = {
    channel: { label: 'General' },
    creds: [apnsCred()],
    deleted: [],
    members: [member(ASKING_USER_ID)],
    message: {
      agent: { name: 'Smith' }, agentId: 'agent-1',
      basisScopes: [{ scopeId: PUSH_TEST_CHANNEL_ID, scopeType: 'channel' }],
      content: 'Private answer', user: null,
    },
    secrets: [apnsSecret()],
    tokens: [{ id: 't1', userId: ASKING_USER_ID, token: 'tok-asking', platform: 'ios' }],
    users: [{ id: ASKING_USER_ID, preferences: { pushShowMessagePreviews: false } }],
  }
  const { apnsPayloads, senders } = recordingSenders()
  await handlePushDispatchWithOriginalAuthority(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload({ authorUserId: undefined, contentVisibility: 'generic',
      recipientUserIds: [ASKING_USER_ID] }),
  )
  assert.equal(apnsPayloads[0]?.body, 'An agent reply is ready.')
})

test('a deleted agent reply does not send its queued preview', async () => {
  const state: FakeState = {
    channel: { label: 'General' },
    creds: [apnsCred()],
    deleted: [],
    members: [member(ASKING_USER_ID)],
    message: {
      agent: { name: 'Smith' }, agentId: 'agent-1',
      basisScopes: [], content: 'Deleted answer', deletedAt: new Date(), user: null,
    },
    secrets: [apnsSecret()],
    tokens: [{ id: 't1', userId: ASKING_USER_ID, token: 'tok-asking', platform: 'ios' }],
  }
  const { apnsCalls, senders } = recordingSenders()
  await handlePushDispatchWithOriginalAuthority(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload({ authorUserId: undefined, contentVisibility: 'generic',
      recipientUserIds: [ASKING_USER_ID] }),
  )
  assert.equal(apnsCalls.length, 0)
})

test('previews a protected reply only when its requester still has access', async () => {
  const state: FakeState = {
    channel: { label: 'General' },
    creds: [apnsCred()],
    deleted: [],
    members: [member(ASKING_USER_ID)],
    message: {
      agent: { name: 'Smith' },
      agentId: 'agent-1',
      content: 'The private source says the answer is 42.',
      basisScopes: [{ scopeId: PUSH_TEST_CHANNEL_ID, scopeType: 'channel' }],
      user: null,
    },
    secrets: [apnsSecret()],
    tokens: [{ id: 'asking-token', userId: ASKING_USER_ID, token: 'tok-asking', platform: 'ios' }],
  }
  const { senders, apnsCalls, apnsPayloads } = recordingSenders()

  await handlePushDispatchWithOriginalAuthority(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload({
      authorName: 'Stale agent label',
      authorUserId: undefined,
      contentSnippet: 'Stale queued text must not reach the lock screen.',
      contentVisibility: 'generic',
      mentionUserIds: [],
      recipientUserIds: [ASKING_USER_ID],
    }),
  )

  assert.deepEqual(apnsCalls.map((target) => target.token), ['tok-asking'])
  assert.equal(apnsPayloads[0]?.title, 'Smith')
  assert.equal(apnsPayloads[0]?.subtitle, '# General')
  assert.equal(apnsPayloads[0]?.body, 'The private source says the answer is 42.')
})

test('a direct message is named without a channel mark and previews words, not Markdown', async () => {
  const state: FakeState = {
    channel: { label: 'Personal Assistant', systemChannelType: 'personal_assistant', type: 'dm' },
    creds: [apnsCred()],
    deleted: [],
    members: [member(USER_2_ID)],
    secrets: [apnsSecret()],
    tokens: [{ id: 't2', userId: USER_2_ID, token: 'tok-u2', platform: 'ios' }],
    users: [{ id: USER_2_ID, preferences: null }],
  }
  const { apnsPayloads, senders } = recordingSenders()
  await handlePushDispatchWithOriginalAuthority(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload({ contentSnippet: 'Created the test person **"Nessie agent check"**. Record id: `f7c7`' }),
  )
  assert.equal(apnsPayloads[0]?.subtitle, 'Personal Assistant')
  assert.equal(apnsPayloads[0]?.body, 'Created the test person "Nessie agent check". Record id: f7c7')
})
