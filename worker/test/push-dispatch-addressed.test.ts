import assert from 'node:assert/strict'
import test from 'node:test'

import { installOriginalAuthorityEnvironment } from '../src/run/original-authority.test-support.js'
import {
  ENCRYPTION_KEY_RING,
  type FakeState,
  handlePushDispatchWithOriginalAuthority,
  installPushRecipientRelay,
  PUSH_TEST_CHANNEL_ID,
  PUSH_TEST_AGENT_ID,
  PUSH_TEST_USER_2_ID,
  PUSH_TEST_USER_3_ID,
  PUSH_TEST_ASKING_USER_ID,
  PUSH_TEST_OTHER_USER_ID,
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
const OTHER_USER_ID = PUSH_TEST_OTHER_USER_ID

installOriginalAuthorityEnvironment()
installPushRecipientRelay()

/**
 * A push addressed to named people rather than a channel's members: a
 * DeepWater result or notice naming its requester (`recipientUserIds`, framed
 * as a mention). It rings only the people it addresses, and a notice whose
 * content is withheld keeps its mention framing and says what kind of news it
 * is in its own words.
 */

// A server message addressed to one person (a DeepWater result naming its
// requester) rings them in an open channel they read without joining, framed
// as a mention, and never rings anybody it does not address.
for (const visibility of ['public', 'private'] as const) {
  const verb = visibility === 'public' ? 'is' : 'is not'
  test(`an addressed, mentioned non-member ${verb} rung in a ${visibility} channel, and nobody else`, async () => {
    const state = {
      creds: [apnsCred()],
      members: [member(USER_2_ID)],
      teamDirectoryUsers: visibility === 'public' ? [USER_3_ID] : [],
      message: { agent: { name: 'DeepWater' }, agentId: PUSH_TEST_AGENT_ID, basisScopes: [], user: null },
      recipientRequests: [],
      users: [
        { id: USER_2_ID, preferences: null },
        { id: USER_3_ID, preferences: null },
      ],
      tokens: [
        { id: 't2', userId: USER_2_ID, token: 'tok-u2', platform: 'ios' as const },
        { id: 't3', userId: USER_3_ID, token: 'tok-u3', platform: 'ios' as const },
      ],
      secrets: [apnsSecret()],
      channel: { label: 'Research', systemChannelType: null, type: 'standard', visibility },
      deleted: [],
    } as FakeState
    const prisma = makeFakePrisma(state)
    const { senders, apnsCalls, apnsPayloads } = recordingSenders()
    await handlePushDispatchWithOriginalAuthority(
      { prisma, encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
      payload({
        authorName: 'DeepWater',
        authorUserId: undefined,
        mentionUserIds: [USER_3_ID, OTHER_USER_ID],
        recipientUserIds: [USER_3_ID],
      }),
    )

    const byToken = new Map(apnsCalls.map((call, index) => [call.token, apnsPayloads[index]]))
    assert.equal(byToken.has('tok-u2'), false, 'a member it does not address is never rung')
    if (visibility === 'public') {
      assert.deepEqual([...new Set(state.recipientRequests.flat())], [USER_3_ID], 'only addressed people are ever candidates')
      assert.match(byToken.get('tok-u3')?.subtitle ?? '', /mentioned you/)
      assert.equal(byToken.get('tok-u3')?.title, 'DeepWater')
    } else {
      assert.equal(byToken.has('tok-u3'), false)
      assert.deepEqual(state.recipientRequests, [], 'a private channel never widens its recipients')
    }
  })
}

// A notice drawn on sources the room does not imply is sent generic: its
// words never reach the lock screen, but it is still a mention of the person
// it addresses, with the mention preference and DeepWater's own wording.
const restrictedNotice = () => payload({
  authorName: 'DeepWater',
  authorUserId: undefined,
  contentSnippet: 'Your DeepWater research “Private acquisition plan” has finished.',
  contentVisibility: 'generic',
  genericBody: 'Your DeepWater research has finished.',
  mentionUserIds: [ASKING_USER_ID],
  recipientUserIds: [ASKING_USER_ID],
})

const restrictedState = (preferences: unknown) => ({
  channel: { label: 'Deals' },
  creds: [apnsCred()],
  deleted: [],
  members: [member(ASKING_USER_ID)],
  message: {
    agent: { name: 'DeepWater' },
    agentId: PUSH_TEST_AGENT_ID,
    basisScopes: [{ scopeId: PUSH_TEST_CHANNEL_ID, scopeType: 'channel' }],
    user: null,
  },
  secrets: [apnsSecret()],
  tokens: [{ id: 'requester-token', userId: ASKING_USER_ID, token: 'tok-requester', platform: 'ios' as const }],
  users: [{ id: ASKING_USER_ID, preferences }],
}) as FakeState

test('a restricted DeepWater notice is a mention of its requester, in its own words', async () => {
  const { senders, apnsCalls, apnsPayloads } = recordingSenders()
  await handlePushDispatchWithOriginalAuthority(
    { prisma: makeFakePrisma(restrictedState(null)), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    restrictedNotice(),
  )
  assert.deepEqual(apnsCalls.map((call) => call.token), ['tok-requester'])
  assert.equal(apnsPayloads[0]?.title, 'DeepWater')
  assert.equal(apnsPayloads[0]?.subtitle, 'mentioned you in # Deals')
  assert.equal(apnsPayloads[0]?.body, 'Your DeepWater research has finished.')
  assert.doesNotMatch(JSON.stringify(apnsPayloads), /Private acquisition plan/)
})

test('a restricted DeepWater notice follows the mention preference, not the message one', async () => {
  const ring = async (preferences: unknown) => {
    const { senders, apnsCalls } = recordingSenders()
    await handlePushDispatchWithOriginalAuthority(
      { prisma: makeFakePrisma(restrictedState(preferences)), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
      restrictedNotice(),
    )
    return apnsCalls.length
  }
  assert.equal(await ring({ pushMessages: false }), 1, 'channel messages off still rings a mention')
  assert.equal(await ring({ pushMentions: false }), 0, 'mentions off keeps it quiet')
})

test('an agent reply uses the current message after access is checked', async () => {
  const { senders, apnsPayloads } = recordingSenders()
  const state = restrictedState(null)
  state.message = { agent: { name: 'Smith' }, agentId: 'agent-1',
    content: 'The current answer is ready.',
    basisScopes: [{ scopeId: PUSH_TEST_CHANNEL_ID, scopeType: 'channel' }], user: null }
  await handlePushDispatchWithOriginalAuthority(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders },
    payload({
      authorUserId: undefined,
      contentVisibility: 'generic',
      mentionUserIds: [],
      recipientUserIds: [ASKING_USER_ID],
    }),
  )
  assert.equal(apnsPayloads[0]?.body, 'The current answer is ready.')
  assert.equal(apnsPayloads[0]?.subtitle, '# Deals')
})
