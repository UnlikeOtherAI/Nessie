import assert from 'node:assert/strict'
import test from 'node:test'

import { installOriginalAuthorityEnvironment } from '../src/run/original-authority.test-support.js'
import {
  type FakeState,
  ENCRYPTION_KEY_RING,
  apnsCred,
  apnsSecret,
  handlePushDispatchWithOriginalAuthority,
  makeFakePrisma,
  member,
  payload,
  recordingSenders,
  PUSH_TEST_ASKING_USER_ID,
  PUSH_TEST_CHANNEL_ID,
  PUSH_TEST_COLLEAGUE_ID,
  PUSH_TEST_ROOT_1_ID,
  PUSH_TEST_ROOT_2_ID,
  PUSH_TEST_ROOT_A_ID,
  PUSH_TEST_ROOT_B_ID,
  PUSH_TEST_THREAD_2_ID,
  PUSH_TEST_THREAD_ID,
  PUSH_TEST_USER_2_ID,
  PUSH_TEST_USER_3_ID,
  installPushRecipientRelay,
} from './push-dispatch-test-support.js'

const ASKING_USER_ID = PUSH_TEST_ASKING_USER_ID
const COLLEAGUE_ID = PUSH_TEST_COLLEAGUE_ID
const USER_2_ID = PUSH_TEST_USER_2_ID
const USER_3_ID = PUSH_TEST_USER_3_ID

installOriginalAuthorityEnvironment()
installPushRecipientRelay()

test('delivers when another reply conversation is open in the same thread container', async () => {
  const state: FakeState = {
    channel: { label: 'General' },
    creds: [apnsCred()],
    deleted: [],
    members: [member(USER_2_ID)],
    secrets: [apnsSecret()],
    surfaceViewers: [{
      userId: USER_2_ID,
      kind: 'channel',
      channelId: PUSH_TEST_CHANNEL_ID,
      rootMessageId: PUSH_TEST_ROOT_A_ID,
      threadId: PUSH_TEST_THREAD_ID,
    }],
    tokens: [{ id: 'iphone', userId: USER_2_ID, token: 'tok-iphone', platform: 'ios' }],
  }
  const { apnsCalls, senders } = recordingSenders()

  const summary = await handlePushDispatchWithOriginalAuthority(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload({ rootMessageId: PUSH_TEST_ROOT_B_ID }),
  )

  assert.deepEqual(summary, { sent: 1, failed: 0, pruned: 0 })
  assert.deepEqual(apnsCalls.map((target) => target.token), ['tok-iphone'])
})

// A reply the agent puts in a reply thread under the requester's message is
// visibly arriving on the conversation's main feed (the summary bar under that
// message), so a client on the feed is watching the requester's own turn.
const interactiveThreadReply = (over: Record<string, unknown> = {}) => payload({
  authorUserId: undefined,
  interactiveReply: true,
  recipientUserIds: [ASKING_USER_ID],
  rootMessageId: PUSH_TEST_ROOT_1_ID,
  ...over,
})

const viewer = (rootMessageId: string | null, threadId = PUSH_TEST_THREAD_ID) => ({
  channelId: PUSH_TEST_CHANNEL_ID,
  kind: 'channel' as const,
  rootMessageId,
  threadId,
  userId: ASKING_USER_ID,
})

const askingUserState = (surfaceViewers: FakeState['surfaceViewers']): FakeState => ({
  channel: { label: 'General' },
  creds: [apnsCred()],
  deleted: [],
  members: [member(ASKING_USER_ID)],
  secrets: [apnsSecret()],
  surfaceViewers,
  tokens: [{ id: 'iphone', userId: ASKING_USER_ID, token: 'tok-iphone', platform: 'ios' }],
})

const pushedTokens = async (state: FakeState, job: ReturnType<typeof payload>): Promise<string[]> => {
  const { senders, apnsCalls } = recordingSenders()
  await handlePushDispatchWithOriginalAuthority(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    job,
  )
  return apnsCalls.map((target) => target.token)
}

test('an agent reply in a reply thread is quiet while the requester watches the conversation feed', async () => {
  assert.deepEqual(
    await pushedTokens(askingUserState([viewer(null)]), interactiveThreadReply()),
    [],
  )
})

test('an agent reply in a reply thread is quiet while the requester has that thread open', async () => {
  assert.deepEqual(
    await pushedTokens(askingUserState([viewer(PUSH_TEST_ROOT_1_ID)]), interactiveThreadReply()),
    [],
  )
})

test('an agent reply in a reply thread still rings when the requester has another reply thread open', async () => {
  assert.deepEqual(
    await pushedTokens(askingUserState([viewer(PUSH_TEST_ROOT_2_ID)]), interactiveThreadReply()),
    ['tok-iphone'],
  )
})

test('an agent reply in a reply thread still rings when the requester is on another conversation', async () => {
  assert.deepEqual(
    await pushedTokens(askingUserState([viewer(null, PUSH_TEST_THREAD_2_ID)]), interactiveThreadReply()),
    ['tok-iphone'],
  )
})

test('an agent reply in a reply thread rings a requester who is not on the channel at all', async () => {
  assert.deepEqual(await pushedTokens(askingUserState([]), interactiveThreadReply()), ['tok-iphone'])
})

test('a person’s own thread reply is not quieted by the feed being open', async () => {
  const state = askingUserState([viewer(null)])
  state.members = [member(ASKING_USER_ID), member(COLLEAGUE_ID)]
  assert.deepEqual(
    await pushedTokens(state, payload({ authorUserId: COLLEAGUE_ID, rootMessageId: PUSH_TEST_ROOT_1_ID })),
    ['tok-iphone'],
  )
})

// A person @mentioned in an open channel they never joined can read it, so they
// are rung as a mention. In a private channel nobody outside the membership is
// ever added, whatever `mentionUserIds` carries.
for (const visibility of ['public', 'private'] as const) {
  const verb = visibility === 'public' ? 'is' : 'is not'
  test(`a mentioned non-member ${verb} rung in a ${visibility} channel`, async () => {
    const state = {
      creds: [apnsCred()],
      members: [member(USER_2_ID)],
      users: [
        { id: USER_2_ID, preferences: null },
        { id: USER_3_ID, preferences: null },
      ],
      teamDirectoryUsers: [USER_3_ID],
      tokens: [
        { id: 't2', userId: USER_2_ID, token: 'tok-u2', platform: 'ios' as const },
        { id: 't3', userId: USER_3_ID, token: 'tok-u3', platform: 'ios' as const },
      ],
      secrets: [apnsSecret()],
      channel: { label: 'General', systemChannelType: null, type: 'standard', visibility },
      deleted: [],
      recipientRequests: [],
    } as FakeState
    const prisma = makeFakePrisma(state)
    const lookedUp: unknown[] = []
    ;(prisma.organizationMember as unknown as { findMany: unknown }).findMany = async (
      args: { where: { userId: { in: string[] } } },
    ) => {
      lookedUp.push(args.where)
      return args.where.userId.in.filter((id) => id === USER_3_ID).map((userId) => ({ userId }))
    }
    const { senders, apnsCalls, apnsPayloads } = recordingSenders()
    await handlePushDispatchWithOriginalAuthority(
      { prisma, encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
      payload({ mentionUserIds: [USER_3_ID] }),
    )

    const byToken = new Map(apnsCalls.map((call, index) => [call.token, apnsPayloads[index]]))
    assert.equal(byToken.has('tok-u2'), true, 'the channel member is rung either way')
    if (visibility === 'public') {
      assert.match(byToken.get('tok-u3')?.subtitle ?? '', /mentioned you/)
    } else {
      assert.equal(byToken.has('tok-u3'), false)
      assert.deepEqual(lookedUp, [], 'a private channel never widens its recipients')
    }
    assert.deepEqual([...new Set(state.recipientRequests?.flat())].sort(),
      visibility === 'public' ? [USER_2_ID, USER_3_ID].sort() : [USER_2_ID])
  })
}
