import assert from 'node:assert/strict'
import test from 'node:test'

import { installOriginalAuthorityEnvironment } from '../src/run/original-authority.test-support.js'
import {
  ENCRYPTION_KEY_RING,
  type FakeState,
  handlePushDispatchWithOriginalAuthority,
  installPushRecipientRelay,
  PUSH_TEST_AUTHOR_ID,
  PUSH_TEST_USER_2_ID,
  PUSH_TEST_USER_3_ID,
  PUSH_TEST_THREAD_ID,
  PUSH_TEST_CHANNEL_ID,
  PUSH_TEST_MESSAGE_ID,
  apnsCred,
  apnsSecret,
  makeFakePrisma,
  member,
  payload,
  recordingSenders,
} from './push-dispatch-test-support.js'

const USER_2_ID = PUSH_TEST_USER_2_ID
const USER_3_ID = PUSH_TEST_USER_3_ID

installOriginalAuthorityEnvironment()
installPushRecipientRelay()

test('excludes members who muted the channel', async () => {
  const state: FakeState = {
    creds: [apnsCred()],
    members: [member(USER_2_ID), member(USER_3_ID, true)],
    tokens: [
      { id: 't2', userId: USER_2_ID, token: 'tok-u2', platform: 'ios' },
      { id: 't3', userId: USER_3_ID, token: 'tok-u3', platform: 'ios' },
    ],
    secrets: [apnsSecret()],
    channel: { label: 'General' },
    deleted: [],
  }
  const { senders, apnsCalls } = recordingSenders()
  const summary = await handlePushDispatchWithOriginalAuthority(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload(),
  )

  assert.equal(summary.sent, 1)
  assert.deepEqual(apnsCalls.map((c) => c.token), ['tok-u2'])
})

test('excludes users currently inside quiet hours', async () => {
  const state: FakeState = {
    creds: [apnsCred()],
    members: [member(USER_2_ID), member(USER_3_ID)],
    users: [
      { id: USER_2_ID, preferences: null },
      {
        id: USER_3_ID,
        preferences: {
          pushQuietHours: { start: '09:00', end: '10:00', timezone: 'America/New_York' },
        },
      },
    ],
    tokens: [
      { id: 't2', userId: USER_2_ID, token: 'tok-u2', platform: 'ios' },
      { id: 't3', userId: USER_3_ID, token: 'tok-u3', platform: 'ios' },
    ],
    secrets: [apnsSecret()],
    channel: { label: 'General' },
    deleted: [],
  }
  const { senders, apnsCalls } = recordingSenders()
  const summary = await handlePushDispatchWithOriginalAuthority(
    {
      prisma: makeFakePrisma(state),
      encryptionKeyRing: ENCRYPTION_KEY_RING,
      senders,
      now: () => new Date('2026-06-07T13:30:00.000Z'),
    },
    payload(),
  )

  assert.equal(summary.sent, 1)
  assert.deepEqual(apnsCalls.map((c) => c.token), ['tok-u2'])
})

test('excludes users with push disabled', async () => {
  const state: FakeState = {
    creds: [apnsCred()],
    members: [member(USER_2_ID), member(USER_3_ID)],
    users: [
      { id: USER_2_ID, preferences: null },
      { id: USER_3_ID, preferences: { pushEnabled: false } },
    ],
    tokens: [
      { id: 't2', userId: USER_2_ID, token: 'tok-u2', platform: 'ios' },
      { id: 't3', userId: USER_3_ID, token: 'tok-u3', platform: 'ios' },
    ],
    secrets: [apnsSecret()],
    channel: { label: 'General' },
    deleted: [],
  }
  const { senders, apnsCalls } = recordingSenders()
  const summary = await handlePushDispatchWithOriginalAuthority(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload(),
  )

  assert.equal(summary.sent, 1)
  assert.deepEqual(apnsCalls.map((c) => c.token), ['tok-u2'])
})

test('notifies users outside quiet hours', async () => {
  const state: FakeState = {
    creds: [apnsCred()],
    members: [member(USER_2_ID)],
    users: [
      {
        id: USER_2_ID,
        preferences: {
          pushQuietHours: { start: '09:00', end: '10:00', timezone: 'America/New_York' },
        },
      },
    ],
    tokens: [{ id: 't2', userId: USER_2_ID, token: 'tok-u2', platform: 'ios' }],
    secrets: [apnsSecret()],
    channel: { label: 'General' },
    deleted: [],
  }
  const { senders, apnsCalls } = recordingSenders()
  const summary = await handlePushDispatchWithOriginalAuthority(
    {
      prisma: makeFakePrisma(state),
      encryptionKeyRing: ENCRYPTION_KEY_RING,
      senders,
      now: () => new Date('2026-06-07T15:30:00.000Z'),
    },
    payload(),
  )

  assert.equal(summary.sent, 1)
  assert.deepEqual(apnsCalls.map((c) => c.token), ['tok-u2'])
})

test('message recipients receive sender-first framing with channel context', async () => {
  const state: FakeState = {
    creds: [apnsCred()],
    members: [member(USER_2_ID), member(USER_3_ID)],
    users: [
      { id: USER_2_ID, preferences: null },
      { id: USER_3_ID, preferences: null },
      { id: PUSH_TEST_AUTHOR_ID, preferences: null, displayName: 'Ada Author' },
    ],
    tokens: [
      { id: 't2', userId: USER_2_ID, token: 'tok-u2', platform: 'ios' },
      { id: 't3', userId: USER_3_ID, token: 'tok-u3', platform: 'ios' },
    ],
    secrets: [apnsSecret()],
    channel: { label: 'General' },
    deleted: [],
  }
  const { senders, apnsCalls, apnsPayloads } = recordingSenders()
  const dispatchPayload = payload({ mentionUserIds: [USER_2_ID] })
  const summary = await handlePushDispatchWithOriginalAuthority(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    dispatchPayload,
  )

  assert.equal(summary.sent, 2)
  const mentionedIdx = apnsCalls.findIndex((call) => call.token === 'tok-u2')
  const unmentionedIdx = apnsCalls.findIndex((call) => call.token === 'tok-u3')
  assert.ok(mentionedIdx >= 0 && unmentionedIdx >= 0)
  assert.equal(apnsPayloads[mentionedIdx]?.title, 'Ada Author')
  assert.equal(apnsPayloads[unmentionedIdx]?.title, 'Ada Author')
  assert.equal(apnsPayloads[mentionedIdx]?.subtitle, 'mentioned you in # General')
  assert.equal(apnsPayloads[unmentionedIdx]?.subtitle, '# General')
  // Both groups retain the exact conversation target and coalescing key.
  assert.equal(apnsPayloads[mentionedIdx]?.collapseId, PUSH_TEST_THREAD_ID)
  assert.deepEqual(apnsPayloads[mentionedIdx]?.data, apnsPayloads[unmentionedIdx]?.data)
  assert.equal(
    apnsPayloads[mentionedIdx]?.data?.url,
    `/channels/${PUSH_TEST_CHANNEL_ID}/threads/${PUSH_TEST_THREAD_ID}/replies/${PUSH_TEST_MESSAGE_ID}`,
  )
})

test('a muted member receives no push even when mentioned', async () => {
  const state: FakeState = {
    creds: [apnsCred()],
    members: [member(USER_2_ID, true), member(USER_3_ID)],
    users: [
      { id: USER_2_ID, preferences: null },
      { id: USER_3_ID, preferences: null },
      { id: PUSH_TEST_AUTHOR_ID, preferences: null, displayName: 'Ada Author' },
    ],
    tokens: [
      { id: 't2', userId: USER_2_ID, token: 'tok-u2', platform: 'ios' },
      { id: 't3', userId: USER_3_ID, token: 'tok-u3', platform: 'ios' },
    ],
    secrets: [apnsSecret()],
    channel: { label: 'General' },
    deleted: [],
  }
  const { senders, apnsCalls, apnsPayloads } = recordingSenders()
  const summary = await handlePushDispatchWithOriginalAuthority(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload({ mentionUserIds: [USER_2_ID] }),
  )

  // The muted mentioned member is suppressed; the alert row + bell badge are
  // still created API-side (covered by the api alert tests).
  assert.equal(summary.sent, 1)
  assert.deepEqual(apnsCalls.map((call) => call.token), ['tok-u3'])
  assert.equal(apnsPayloads[0]?.title, 'Ada Author')
  assert.equal(apnsPayloads[0]?.subtitle, '# General')
})
