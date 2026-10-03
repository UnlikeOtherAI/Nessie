import assert from 'node:assert/strict'

import { startRoomHarness, type Room, type RoomHarness } from './room-run-harness.js'
import { runDatabaseTest } from './support.js'

// A person asks their own Personal Assistant, in its DM, about their mail, end
// to end through the real run executor with only inference pointed at the mock
// provider.
//
// Seen live: the answer came back with "This reply used sources that aren't
// available to everyone who can read this channel" and a Share button, in a
// conversation nobody else can read. A Gmail read stamps the mailbox owner's
// user scope, and the owner's own assistant DM did not imply it. The DM's key
// and its one member both name that person, so it now does
// (docs/standards/disclosure-boundaries.md → "A sole reader").

const QUESTION = 'Anything new from Jana?'
const ANSWER = 'I could not read your mail yet: grant Gmail access with the button above.'

// The read runs against a Google account that lacks the Gmail scope, so the
// tool stamps the owner's scope and posts its grant card without a network
// call — the same stamp a successful read makes before it fetches anything.
const READ_MAIL = [{ arguments: { query: 'from:jana' }, toolName: 'gmail_search' }]
const LOAD_MAIL = [{ arguments: { action: 'load', operationIds: ['gmail_search'] },
  toolName: 'tool_catalog' }]

const seedPersonalAssistantDm = async (harness: RoomHarness, room: Room): Promise<Room> => {
  const { prisma } = harness
  const assistant = await prisma.agent.create({
    data: {
      agentKind: 'personal_assistant',
      delegationMode: 'act_as_requesting_user',
      name: 'Personal Assistant',
      organizationId: room.organizationId,
      surfacePolicy: 'dm_only',
      systemManaged: true,
    },
  })
  const dm = await prisma.channel.create({
    data: {
      dmKey: `pa:${room.organizationId}:${room.ownerId}:${room.teamId}`,
      label: 'Personal Assistant',
      members: { create: { userId: room.ownerId } },
      organizationId: room.organizationId,
      projectId: room.projectId,
      systemChannelType: 'personal_assistant',
      teamId: room.teamId,
      type: 'dm',
      visibility: 'private',
    },
  })
  await prisma.agentBinding.create({ data: { agentId: assistant.id, channelId: dm.id } })
  const thread = await prisma.thread.create({ data: { channelId: dm.id } })
  await prisma.commsConnection.create({
    data: {
      externalTenantId: 'google',
      externalUserId: `owner-${room.ownerId}@example.test`,
      organizationId: room.organizationId,
      teamId: room.teamId,
      ownerUserId: room.ownerId,
      provider: 'google',
    },
  })
  return { ...room, agentId: assistant.id, roomId: dm.id, roomThreadId: thread.id }
}

// The grant card names the owner's missing permission, so it is stamped like
// the reply it comes with, in the card's own write.
const grantCardOf = async (harness: RoomHarness, dm: Room) => {
  const cards = await harness.prisma.message.findMany({
    include: { basisScopes: true },
    where: { metadata: { equals: 'google_scope_request', path: ['card', 'kind'] }, threadId: dm.roomThreadId },
  })
  assert.equal(cards.length, 1, 'the Gmail read ran as the owner and posted its grant card')
  return cards[0]!
}

runDatabaseTest('a Personal Assistant answering from its owner\'s mail', async (t) => {
  const harness = await startRoomHarness()
  t.after(harness.close)

  await t.test('in the owner\'s own DM the answer carries no restriction', async (st) => {
    const room = await harness.seedRoom(st, ['Ondrej'])
    const dm = await seedPersonalAssistantDm(harness, room)

    const { posted, runId } = await harness.ask(dm, {
      asUserId: room.ownerId,
      question: QUESTION,
      text: ANSWER,
      toolCallTurns: [LOAD_MAIL, READ_MAIL],
    })

    const card = await grantCardOf(harness, dm)
    assert.deepEqual(card.basisScopes, [])
    assert.equal(await harness.readableBy(dm, room.ownerId, card), true)
    assert.deepEqual(posted.basisScopes, [])
    assert.equal(await harness.prisma.runBasisScope.count({ where: { runId } }), 0)
    assert.equal(await harness.readableBy(dm, room.ownerId, posted), true)
  })

  await t.test('a DM that has gained a second member gets the owner\'s answer, never their card', async (st) => {
    const room = await harness.seedRoom(st, ['Ondrej', 'Colleague'])
    const dm = await seedPersonalAssistantDm(harness, room)
    const colleagueId = room.people['Colleague']!
    // Nothing in the product adds a member to a system DM (`canModifyChannel`
    // refuses them all); this proves the membership half of the rule.
    await harness.prisma.channelMember.create({ data: { channelId: dm.roomId, userId: colleagueId } })

    const { posted } = await harness.ask(dm, {
      asUserId: room.ownerId,
      question: QUESTION,
      text: ANSWER,
      toolCallTurns: [LOAD_MAIL, READ_MAIL],
    })

    // The DM is no longer the owner's alone, so the card that names their
    // missing permission is posted nowhere: the answer tells them to do it
    // privately (docs/standards/disclosure-boundaries.md → "A requested
    // share is the room's own content").
    const cards = await harness.prisma.message.count({
      where: { metadata: { equals: 'google_scope_request', path: ['card', 'kind'] }, threadId: dm.roomThreadId },
    })
    assert.equal(cards, 0)
    // The answer is the owner's own, asked for in their own turn: theirs to
    // share with whoever is in the room (rule 4).
    assert.deepEqual(posted.basisScopes, [])
    assert.equal(await harness.readableBy(dm, room.ownerId, posted), true)
    assert.equal(await harness.readableBy(dm, colleagueId, posted), true)
  })
})
