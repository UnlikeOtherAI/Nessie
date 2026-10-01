import assert from 'node:assert/strict'
import test from 'node:test'

import { installOriginalAuthorityEnvironment } from '../src/run/original-authority.test-support.js'
import {
  ENCRYPTION_KEY_RING,
  type FakeState,
  handlePushDispatchWithOriginalAuthority,
  apnsCred,
  apnsSecret,
  fcmCred,
  fcmSecret,
  makeFakePrisma,
  member,
  payload,
  recordingSenders,
  installPushRecipientRelay,
  PUSH_TEST_AUTHOR_ID,
  PUSH_TEST_AGENT_ID,
  PUSH_TEST_ASKING_USER_ID,
  PUSH_TEST_CHANNEL_ID,
  PUSH_TEST_MESSAGE_ID,
  PUSH_TEST_THREAD_ID,
  PUSH_TEST_THREAD_2_ID,
  PUSH_TEST_DEACTIVATED_GRANTOR_ID,
  PUSH_TEST_OTHER_USER_ID,
  PUSH_TEST_USER_2_ID,
  PUSH_TEST_USER_3_ID,
} from './push-dispatch-test-support.js'

const ORGANIZATION_ID = '00000000-0000-4000-8000-000000000010'
const AUTHOR_ID = PUSH_TEST_AUTHOR_ID
const USER_2_ID = PUSH_TEST_USER_2_ID
const USER_3_ID = PUSH_TEST_USER_3_ID
const ASKING_USER_ID = PUSH_TEST_ASKING_USER_ID
const OTHER_USER_ID = PUSH_TEST_OTHER_USER_ID
const DEACTIVATED_GRANTOR_ID = PUSH_TEST_DEACTIVATED_GRANTOR_ID
const AGENT_ID = PUSH_TEST_AGENT_ID

installOriginalAuthorityEnvironment()
installPushRecipientRelay()

test('early-returns when no push credentials are configured', async () => {
  const state: FakeState = {
    creds: [],
    members: [member(USER_2_ID)],
    tokens: [{ id: 't1', userId: USER_2_ID, token: 'tok', platform: 'ios' }],
    secrets: [],
    channel: { label: 'General' },
    deleted: [],
  }
  const { senders, apnsCalls, fcmCalls } = recordingSenders()
  const summary = await handlePushDispatchWithOriginalAuthority(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload(),
  )
  assert.deepEqual(summary, { sent: 0, failed: 0, pruned: 0 })
  assert.equal(apnsCalls.length, 0)
  assert.equal(fcmCalls.length, 0)
})

test('skips a push when the recipient is actively viewing its exact thread', async () => {
  const state: FakeState = {
    channel: { label: 'General' },
    creds: [apnsCred()],
    deleted: [],
    members: [member(USER_2_ID)],
    secrets: [apnsSecret()],
    surfaceViewers: [{ userId: USER_2_ID, kind: 'channel', channelId: PUSH_TEST_CHANNEL_ID, rootMessageId: null, threadId: PUSH_TEST_THREAD_ID }],
    tokens: [{ id: 't2', userId: USER_2_ID, token: 'tok-u2', platform: 'ios' }],
  }
  const { senders, apnsCalls } = recordingSenders()

  const summary = await handlePushDispatchWithOriginalAuthority(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload(),
  )

  assert.deepEqual(summary, { sent: 0, failed: 0, pruned: 0 })
  assert.deepEqual(apnsCalls, [])
})

test('delivers to every device when a foreground window is in a different thread', async () => {
  const state: FakeState = {
    channel: { label: 'General' },
    creds: [apnsCred(), fcmCred()],
    deleted: [],
    members: [member(USER_2_ID)],
    unreadAttentionCount: 2,
    unreadMessageCount: 3,
    secrets: [apnsSecret(), fcmSecret()],
    surfaceViewers: [{ userId: USER_2_ID, kind: 'channel', channelId: PUSH_TEST_CHANNEL_ID, rootMessageId: null, threadId: PUSH_TEST_THREAD_2_ID }],
    tokens: [
      { id: 'iphone', userId: USER_2_ID, token: 'tok-iphone', platform: 'ios' },
      { id: 'ipad', userId: USER_2_ID, token: 'tok-ipad', platform: 'ios' },
      { id: 'android', userId: USER_2_ID, token: 'tok-android', platform: 'android' },
    ],
  }
  const { apnsCalls, apnsPayloads, fcmCalls, fcmPayloads, senders } = recordingSenders()

  const summary = await handlePushDispatchWithOriginalAuthority(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload(),
  )

  assert.deepEqual(summary, { sent: 3, failed: 0, pruned: 0 })
  assert.deepEqual(apnsCalls.map((target) => target.token), ['tok-iphone', 'tok-ipad'])
  assert.deepEqual(fcmCalls.map((target) => target.token), ['tok-android'])
  assert.equal(apnsPayloads[0]?.badge, 5)
  assert.equal(apnsPayloads[1]?.badge, 5)
  assert.equal(fcmPayloads[0]?.badge, 5)
  assert.equal(
    apnsPayloads[0]?.data?.url,
    `/channels/${PUSH_TEST_CHANNEL_ID}/threads/${PUSH_TEST_THREAD_ID}/replies/${PUSH_TEST_MESSAGE_ID}`,
  )
})

test('a frozen announcement recipient receives one push despite channel mute and message preferences', async () => {
  const state: FakeState = {
    channel: { label: 'Announcements' },
    creds: [apnsCred()],
    deleted: [],
    members: [member(USER_2_ID, true)],
    users: [{ id: USER_2_ID, preferences: { pushMessages: false, pushMentions: false } }],
    message: { isAnnouncement: true, agent: null, agentId: null,
      basisScopes: [], user: { displayName: 'Admin' } },
    announcementDeliveries: [{ recipientUserId: USER_2_ID, recipientUoaSub: null }],
    secrets: [apnsSecret()],
    tokens: [{ id: 'iphone', userId: USER_2_ID, token: 'tok-u2', platform: 'ios' }],
  }
  const { senders, apnsCalls, apnsPayloads } = recordingSenders()
  const result = await handlePushDispatchWithOriginalAuthority(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload({ mentionUserIds: [USER_2_ID] }),
  )
  assert.equal(result.sent, 1)
  assert.deepEqual(apnsCalls.map((call) => call.token), ['tok-u2'])
  assert.equal(apnsPayloads[0]?.data?.url,
    `/channels/${PUSH_TEST_CHANNEL_ID}/threads/${PUSH_TEST_THREAD_ID}/replies/${PUSH_TEST_MESSAGE_ID}`)
})

test('a cancelled announcement cannot send its queued push', async () => {
  const state: FakeState = {
    channel: { label: 'Announcements' },
    creds: [apnsCred()],
    deleted: [],
    members: [member(USER_2_ID)],
    message: { isAnnouncement: true, deletedAt: new Date(), agent: null, agentId: null,
      basisScopes: [], user: { displayName: 'Admin' } },
    announcementDeliveries: [{ recipientUserId: USER_2_ID, recipientUoaSub: null }],
    secrets: [apnsSecret()],
    tokens: [{ id: 'iphone', userId: USER_2_ID, token: 'tok-u2', platform: 'ios' }],
  }
  const { senders, apnsCalls } = recordingSenders()
  const result = await handlePushDispatchWithOriginalAuthority(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload(),
  )
  assert.equal(result.sent, 0)
  assert.deepEqual(apnsCalls, [])
})

test('sends an interactive agent reply to its explicit requester', async () => {
  const state: FakeState = {
    channel: { label: 'General' },
    creds: [apnsCred()],
    deleted: [],
    members: [member(ASKING_USER_ID), member(OTHER_USER_ID)],
    secrets: [apnsSecret()],
    tokens: [
      { id: 'asking-token', userId: ASKING_USER_ID, token: 'tok-asking', platform: 'ios' },
      { id: 'other-token', userId: OTHER_USER_ID, token: 'tok-other', platform: 'ios' },
    ],
  }
  const { senders, apnsCalls } = recordingSenders()

  await handlePushDispatchWithOriginalAuthority(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload({ authorUserId: undefined, recipientUserIds: [ASKING_USER_ID] }),
  )

  assert.deepEqual(apnsCalls.map((target) => target.token), ['tok-asking'])
})

test('withholds a generic protected reply after its source access is revoked', async () => {
  const state: FakeState = {
    channel: { label: 'General' },
    creds: [apnsCred()],
    deleted: [],
    members: [member(ASKING_USER_ID)],
    message: {
      agent: { name: 'Smith' },
      agentId: AGENT_ID,
      basisScopes: [{ scopeId: 'project-that-was-revoked', scopeType: 'project' }],
      user: null,
    },
    secrets: [apnsSecret()],
    tokens: [{ id: 'asking-token', userId: ASKING_USER_ID, token: 'tok-asking', platform: 'ios' }],
  }
  const { senders, apnsCalls } = recordingSenders()

  await handlePushDispatchWithOriginalAuthority(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload({
      authorUserId: undefined,
      contentVisibility: 'generic',
      mentionUserIds: [],
      recipientUserIds: [ASKING_USER_ID],
    }),
  )

  assert.deepEqual(apnsCalls, [])
})

test('withholds a generic protected reply when its grantor has been deactivated', async () => {
  const state: FakeState = {
    activeOrganizationMemberIds: [ASKING_USER_ID],
    channel: { label: 'General' },
    creds: [apnsCred()],
    deleted: [],
    disclosureGrants: [{ grantedByUserId: DEACTIVATED_GRANTOR_ID }],
    members: [member(ASKING_USER_ID)],
    message: {
      agent: { name: 'Smith' },
      agentId: AGENT_ID,
      basisScopes: [{ scopeId: DEACTIVATED_GRANTOR_ID, scopeType: 'user' }],
      user: null,
    },
    secrets: [apnsSecret()],
    tokens: [{ id: 'asking-token', userId: ASKING_USER_ID, token: 'tok-asking', platform: 'ios' }],
  }
  const { senders, apnsCalls } = recordingSenders()

  await handlePushDispatchWithOriginalAuthority(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload({
      authorUserId: undefined,
      contentVisibility: 'generic',
      mentionUserIds: [],
      recipientUserIds: [ASKING_USER_ID],
    }),
  )

  assert.deepEqual(apnsCalls, [])
})

test('excludes the author and notifies only active organization members', async () => {
  // The handler requires an active organization membership as well as channel
  // membership, so deactivated users cannot receive a retained-channel push.
  const state: FakeState = {
    creds: [apnsCred()],
    members: [member(USER_2_ID)],
    tokens: [{ id: 't2', userId: USER_2_ID, token: 'tok-u2', platform: 'ios' }],
    secrets: [apnsSecret()],
    channel: { label: 'General' },
    deleted: [],
    recipientRequests: [],
  }
  const prisma = makeFakePrisma(state)
  const { senders, apnsCalls } = recordingSenders()
  const summary = await handlePushDispatchWithOriginalAuthority(
    { prisma, encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload({ authorUserId: AUTHOR_ID }),
  )
  assert.deepEqual([...new Set(state.recipientRequests?.flat())], [USER_2_ID],
    'only an active original team recipient reaches the real recipient reader')
  assert.equal(summary.sent, 1)
  assert.deepEqual(apnsCalls.map((c) => c.token), ['tok-u2'])
})

test('only sends to configured-provider tokens', async () => {
  // APNs configured, FCM not. An android token must be skipped, ios delivered.
  const state: FakeState = {
    creds: [apnsCred()],
    members: [member(USER_2_ID), member(USER_3_ID)],
    tokens: [
      { id: 'ios1', userId: USER_2_ID, token: 'ios-tok', platform: 'ios' },
      { id: 'and1', userId: USER_3_ID, token: 'and-tok', platform: 'android' },
    ],
    secrets: [apnsSecret()],
    channel: { label: 'General' },
    deleted: [],
  }
  const { senders, apnsCalls, fcmCalls } = recordingSenders()
  const summary = await handlePushDispatchWithOriginalAuthority(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload(),
  )
  assert.deepEqual(apnsCalls.map((c) => c.token), ['ios-tok'])
  assert.equal(fcmCalls.length, 0)
  assert.equal(summary.sent, 1)
})

test('scopes native device-token delivery to the dispatch organization', async () => {
  const state: FakeState = {
    creds: [apnsCred()],
    members: [member(USER_2_ID)],
    tokens: [{ id: 'ios1', userId: USER_2_ID, token: 'ios-tok', platform: 'ios' }],
    secrets: [apnsSecret()],
    channel: { label: 'General' },
    deleted: [],
  }
  const prisma = makeFakePrisma(state)
  let deviceWhere: unknown
  prisma.deviceToken.findMany = (async ({ where }: { where: unknown }) => {
    deviceWhere = where
    return state.tokens
  }) as typeof prisma.deviceToken.findMany

  await handlePushDispatchWithOriginalAuthority(
    { prisma, encryptionKeyRing: ENCRYPTION_KEY_RING, senders: recordingSenders().senders },
    payload({ organizationId: ORGANIZATION_ID }),
  )

  assert.deepEqual(deviceWhere, {
    organizationId: ORGANIZATION_ID,
    userId: { in: [USER_2_ID] },
    inactiveAt: null,
  })
})

test('routes ios→apns and android→fcm when both providers configured', async () => {
  const state: FakeState = {
    creds: [apnsCred(), fcmCred()],
    members: [member(USER_2_ID), member(USER_3_ID)],
    tokens: [
      { id: 'ios1', userId: USER_2_ID, token: 'ios-tok', platform: 'ios' },
      { id: 'and1', userId: USER_3_ID, token: 'and-tok', platform: 'android' },
    ],
    secrets: [apnsSecret(), fcmSecret()],
    channel: { label: 'General' },
    deleted: [],
  }
  const { senders, apnsCalls, fcmCalls } = recordingSenders()
  const summary = await handlePushDispatchWithOriginalAuthority(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload(),
  )
  assert.deepEqual(apnsCalls.map((c) => c.token), ['ios-tok'])
  assert.deepEqual(fcmCalls.map((c) => c.token), ['and-tok'])
  assert.equal(summary.sent, 2)
})

test('uses the APNs host environment registered by an iOS device', async () => {
  const state: FakeState = {
    creds: [apnsCred()],
    members: [member(USER_2_ID)],
    tokens: [
      {
        id: 'ios1',
        userId: USER_2_ID,
        token: 'ios-sandbox-token',
        platform: 'ios',
        apnsEnvironment: 'sandbox',
      },
    ],
    secrets: [apnsSecret()],
    channel: { label: 'General' },
    deleted: [],
  }
  const { senders, apnsCredentials } = recordingSenders()

  await handlePushDispatchWithOriginalAuthority(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload(),
  )

  assert.equal(apnsCredentials[0]?.environment, 'sandbox')
})

test('a deadToken result prunes that device-token row', async () => {
  const state: FakeState = {
    creds: [apnsCred()],
    members: [member(USER_2_ID)],
    tokens: [{ id: 'dead1', userId: USER_2_ID, token: 'dead-tok', platform: 'ios' }],
    secrets: [apnsSecret()],
    channel: { label: 'General' },
    deleted: [],
  }
  const { senders, results } = recordingSenders()
  results.set('dead-tok', { ok: false, status: 410, deadToken: true, error: 'Unregistered' })
  const summary = await handlePushDispatchWithOriginalAuthority(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload(),
  )
  assert.equal(summary.failed, 1)
  assert.equal(summary.pruned, 1)
  assert.deepEqual(state.deleted, ['dead1'])
})

test('does not throw or prune when a sender rejects', async () => {
  const state: FakeState = {
    creds: [apnsCred()],
    members: [member(USER_2_ID)],
    tokens: [{ id: 't1', userId: USER_2_ID, token: 'tok', platform: 'ios' }],
    secrets: [apnsSecret()],
    channel: { label: 'General' },
    deleted: [],
  }
  const senders: PushSenders = {
    sendApns: async () => {
      throw new Error('network down')
    },
    sendFcm: async () => ({ ok: true, status: 200, deadToken: false }),
  }
  const summary = await handlePushDispatchWithOriginalAuthority(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload(),
  )
  assert.equal(summary.failed, 1)
  assert.equal(summary.sent, 0)
  assert.deepEqual(state.deleted, [])
})
