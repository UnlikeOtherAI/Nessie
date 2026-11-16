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

// A reply rings its thread, not its room (docs/web-push.md → "Who a reply
// rings"): the root's followers and the people the reply mentions.

const roomState = (over: Partial<FakeState> = {}): FakeState => ({
  channel: { label: 'General', type: 'standard' },
  creds: [apnsCred()],
  deleted: [],
  members: [member('follower'), member('bystander'), member('mentioned')],
  secrets: [apnsSecret()],
  tokens: [
    { id: 'follower-phone', userId: 'follower', token: 'tok-follower', platform: 'ios' },
    { id: 'bystander-phone', userId: 'bystander', token: 'tok-bystander', platform: 'ios' },
    { id: 'mentioned-phone', userId: 'mentioned', token: 'tok-mentioned', platform: 'ios' },
    { id: 'outsider-phone', userId: 'outsider', token: 'tok-outsider', platform: 'ios' },
  ],
  followers: ['follower', 'author-1'],
  ...over,
})

const pushedTokens = async (state: FakeState, job: ReturnType<typeof payload>): Promise<string[]> => {
  const { senders, apnsCalls } = recordingSenders()
  await handlePushDispatch(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    job,
  )
  return apnsCalls.map((target) => target.token).sort()
}

test('a reply rings its root\'s followers and the people it mentions, not the whole room', async () => {
  assert.deepEqual(
    await pushedTokens(roomState(), payload({ rootMessageId: 'root-1', mentionUserIds: ['mentioned'] })),
    ['tok-follower', 'tok-mentioned'],
  )
})

test('a reply nobody follows besides its author rings nobody', async () => {
  assert.deepEqual(
    await pushedTokens(roomState({ followers: ['author-1'] }), payload({ rootMessageId: 'root-1' })),
    [],
  )
})

test('a muted follower stays quiet', async () => {
  const state = roomState({ members: [member('follower', true), member('bystander')] })
  assert.deepEqual(await pushedTokens(state, payload({ rootMessageId: 'root-1' })), [])
})

for (const visibility of ['public', 'private'] as const) {
  const verb = visibility === 'public' ? 'is' : 'is not'
  test(`a follower who never joined a ${visibility} room ${verb} rung`, async () => {
    const state = roomState({
      channel: { label: 'General', systemChannelType: null, type: 'standard', visibility } as FakeState['channel'],
      followers: ['outsider'],
      users: ['follower', 'bystander', 'mentioned', 'outsider'].map((id) => ({ id, preferences: null })),
    })
    const prisma = makeFakePrisma(state)
    ;(prisma.organizationMember as unknown as { findMany: unknown }).findMany = async (
      args: { where: { userId: { in: string[] } } },
    ) => args.where.userId.in.map((userId) => ({ userId }))
    const { senders, apnsCalls, apnsPayloads } = recordingSenders()
    await handlePushDispatch(
      { prisma, encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
      payload({ rootMessageId: 'root-1' }),
    )
    if (visibility === 'public') {
      assert.deepEqual(apnsCalls.map((call) => call.token), ['tok-outsider'])
      assert.doesNotMatch(apnsPayloads[0]?.subtitle ?? '', /mentioned you/, 'following is not a mention')
    } else {
      assert.deepEqual(apnsCalls, [])
    }
  })
}

test('a top-level message still rings every member but its author', async () => {
  assert.deepEqual(
    await pushedTokens(roomState(), payload()),
    ['tok-bystander', 'tok-follower', 'tok-mentioned'],
  )
})

test('a reply in a direct message keeps the room\'s audience', async () => {
  const state = roomState({ channel: { label: 'Ondrej', type: 'dm' }, followers: [] })
  assert.deepEqual(
    await pushedTokens(state, payload({ rootMessageId: 'root-1' })),
    ['tok-bystander', 'tok-follower', 'tok-mentioned'],
  )
})

test('a reply job that names its recipients rings exactly those people', async () => {
  assert.deepEqual(
    await pushedTokens(roomState({ followers: [] }), payload({
      authorUserId: undefined, recipientUserIds: ['bystander'], rootMessageId: 'root-1',
    })),
    ['tok-bystander'],
  )
})
