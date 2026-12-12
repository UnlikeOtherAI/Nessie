import assert from 'node:assert/strict'

import { startRoomHarness, type Room, type RoomHarness } from './room-run-harness.js'
import { runDatabaseTest } from './support.js'

// A person's own Google estate asked for in a shared public room, end to end
// through the real run executor with only inference pointed at the mock
// provider (docs/standards/disclosure-boundaries.md → "A requested share is
// the room's own content").
//
// The person's own answer is theirs to share, so it lands as the room's own
// content (rule 4). The card a read raises names their missing account and
// opens their own settings, so it never lands in the room: it goes to their
// own Personal Assistant conversation, and the answer says so.
//
// The reads run against an account that is missing or lacks the scope, so
// each tool stamps the owner's `user` scope without a network call — the same
// stamp a successful read makes before it fetches anything.

const ANSWER = 'You need to connect Google privately first — the button is in your assistant conversation.'

const loadAndCall = (toolName: string, args: Record<string, unknown> = {}) => [
  [{ arguments: { action: 'load', operationIds: [toolName] }, toolName: 'tool_catalog' }],
  [{ arguments: args, toolName }],
]

/** One Personal Assistant for the organisation and each person's own conversation with it. */
const seedAssistantHomes = async (harness: RoomHarness, room: Room, userIds: readonly string[]) => {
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
  const homes = new Map<string, { channelId: string; threadId: string }>()
  for (const userId of userIds) {
    const dm = await prisma.channel.create({
      data: {
        dmKey: `pa:${room.organizationId}:${userId}:${room.teamId}`,
        label: 'Personal Assistant',
        members: { create: { userId } },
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
    homes.set(userId, { channelId: dm.id, threadId: thread.id })
  }
  return homes
}

const cardsIn = (harness: RoomHarness, threadId: string) => harness.prisma.message.findMany({
  include: { basisScopes: true },
  where: { metadata: { equals: 'google_scope_request', path: ['card', 'kind'] }, threadId },
})

const isMember = async (harness: RoomHarness, channelId: string, userId: string): Promise<boolean> =>
  (await harness.prisma.channelMember.count({ where: { channelId, userId } })) > 0

runDatabaseTest('a person\'s own Google estate asked for in a shared room', async (t) => {
  const harness = await startRoomHarness()
  t.after(harness.close)

  await t.test('a connect card lands only in the asker\'s own conversation', async (st) => {
    const room = await harness.seedRoom(st, ['Ondrej', 'Colleague'])
    const colleagueId = room.people['Colleague']!
    const homes = await seedAssistantHomes(harness, room, [room.ownerId])
    await harness.prisma.agent.update({ data: { toolPolicy: { gmail_search: true } }, where: { id: room.agentId } })

    const { posted } = await harness.ask(room, {
      asUserId: room.ownerId,
      question: 'Did Jana email me this week?',
      text: ANSWER,
      toolCallTurns: loadAndCall('gmail_search', { query: 'from:jana' }),
    })

    assert.deepEqual(await cardsIn(harness, room.roomThreadId), [], 'no card in the shared room')
    const home = homes.get(room.ownerId)!
    const [card, ...more] = await cardsIn(harness, home.threadId)
    assert.ok(card, 'the card is in the asker\'s own Personal Assistant conversation')
    assert.equal(more.length, 0)
    assert.deepEqual(card.metadata, {
      card: { capabilityId: 'gmail.read', kind: 'google_scope_request', remedy: 'connect' },
    })
    assert.equal(await isMember(harness, home.channelId, room.ownerId), true)
    assert.equal(await isMember(harness, home.channelId, colleagueId), false)
    // The answer in the room is the asker's own to share: the room's content.
    assert.deepEqual(posted.basisScopes, [])
    assert.equal(await harness.readableBy(room, colleagueId, posted), true)
    assert.ok(posted.rootMessageId, 'the agent answered in a reply thread under the question')
  })

  await t.test('the CEO\'s own calendar answer is the room\'s own content', async (st) => {
    const room = await harness.seedRoom(st, ['CEO', 'Developer'])
    const developerId = room.people['Developer']!
    const homes = await seedAssistantHomes(harness, room, [room.ownerId])
    await harness.prisma.agent.update({
      data: { toolPolicy: { calendar_events_list: true } },
      where: { id: room.agentId },
    })
    // An account without the calendar scope: the read stamps the CEO's scope
    // and raises the grant card, with no network call.
    await harness.prisma.commsConnection.create({
      data: {
        externalTenantId: 'google',
        externalUserId: `ceo-${room.ownerId}@example.test`,
        organizationId: room.organizationId,
        teamId: room.teamId,
        ownerUserId: room.ownerId,
        provider: 'google',
      },
    })

    const { posted, runId } = await harness.ask(room, {
      asUserId: room.ownerId,
      question: 'What is on my calendar tomorrow?',
      text: ANSWER,
      toolCallTurns: loadAndCall('calendar_events_list'),
    })

    const ceoScope = { scopeId: room.ownerId, scopeType: 'user' }
    // The run read the CEO's own estate, and its own records keep that.
    const runBasis = await harness.prisma.runBasisScope.findMany({ where: { runId } })
    assert.ok(runBasis.some((row) => row.scopeType === ceoScope.scopeType && row.scopeId === ceoScope.scopeId))
    // The answer is the room's own: the developer reads it, with no placeholder.
    assert.deepEqual(posted.basisScopes, [])
    assert.equal(await harness.readableBy(room, developerId, posted), true)
    const requestedShare = (posted.metadata as { requestedShare?: { byUserId: string } }).requestedShare
    assert.equal(requestedShare?.byUserId, room.ownerId)
    assert.deepEqual(await cardsIn(harness, room.roomThreadId), [])
    assert.equal((await cardsIn(harness, homes.get(room.ownerId)!.threadId)).length, 1)
  })

  await t.test('a developer asking for the CEO\'s calendar gets nothing of it', async (st) => {
    const room = await harness.seedRoom(st, ['CEO', 'Developer'])
    const developerId = room.people['Developer']!
    const homes = await seedAssistantHomes(harness, room, [room.ownerId, developerId])
    await harness.prisma.agent.update({
      data: { toolPolicy: { calendar_events_list: true } },
      where: { id: room.agentId },
    })
    await harness.prisma.commsConnection.create({
      data: {
        externalTenantId: 'google',
        externalUserId: `ceo-${room.ownerId}@example.test`,
        organizationId: room.organizationId,
        teamId: room.teamId,
        ownerUserId: room.ownerId,
        provider: 'google',
      },
    })

    const { runId } = await harness.ask(room, {
      asUserId: developerId,
      question: 'What is on the CEO\'s calendar tomorrow?',
      text: ANSWER,
      toolCallTurns: loadAndCall('calendar_events_list'),
    })

    // A Google read acts only as the person asking: nothing of the CEO's
    // estate entered the run, and no card was raised for the CEO.
    const runBasis = await harness.prisma.runBasisScope.findMany({ where: { runId } })
    assert.ok(!runBasis.some((row) => row.scopeType === 'user' && row.scopeId === room.ownerId))
    assert.equal((await cardsIn(harness, homes.get(room.ownerId)!.threadId)).length, 0)
    // The developer, who has no account, is asked to connect in their own conversation.
    assert.equal((await cardsIn(harness, homes.get(developerId)!.threadId)).length, 1)
    assert.deepEqual(await cardsIn(harness, room.roomThreadId), [])
  })
})
