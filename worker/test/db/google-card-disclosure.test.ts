import assert from 'node:assert/strict'

import { startRoomHarness, type Room, type RoomHarness } from './room-run-harness.js'
import { runDatabaseTest } from './support.js'

// An agent its owner granted the Gmail read, in a shared public room, asked by
// that owner, who has no Google account yet — end to end through the real run
// executor with only inference pointed at the mock provider.
//
// The card the read posts names the asker's missing account. It used to be a
// plain insert with no basis, so everyone in the room read it; it is now
// stamped like the reply it comes with (docs/standards/google-workspace.md).

const QUESTION = 'Did Jana email me this week?'
const ANSWER = 'Connect Google with the button above, then ask me again.'

const cardOf = async (harness: RoomHarness, room: Room) => {
  const cards = await harness.prisma.message.findMany({
    include: { basisScopes: true },
    where: { metadata: { equals: 'google_scope_request', path: ['card', 'kind'] }, threadId: room.roomThreadId },
  })
  assert.equal(cards.length, 1, 'the Gmail read ran as the person who asked and posted its card')
  return cards[0]!
}

runDatabaseTest('an agent\'s Google card in a shared room', async (t) => {
  const harness = await startRoomHarness()
  t.after(harness.close)

  await t.test('is the asker\'s alone and lands beside the reply', async (st) => {
    const room = await harness.seedRoom(st, ['Ondrej', 'Colleague'])
    const colleagueId = room.people['Colleague']!
    // The Gmail tools carry `requiresExplicitGrant`: the owner's grant is the
    // agent's own policy saying so.
    await harness.prisma.agent.update({ data: { toolPolicy: { gmail_search: true } }, where: { id: room.agentId } })

    const { posted } = await harness.ask(room, {
      asUserId: room.ownerId,
      question: QUESTION,
      text: ANSWER,
      toolCallTurns: [
        [{ arguments: { action: 'load', operationIds: ['gmail_search'] }, toolName: 'tool_catalog' }],
        [{ arguments: { query: 'from:jana' }, toolName: 'gmail_search' }],
      ],
    })

    const card = await cardOf(harness, room)
    assert.deepEqual(card.metadata, {
      card: { capabilityId: 'gmail.read', kind: 'google_scope_request', remedy: 'connect' },
    })
    const askerOnly = [{ scopeId: room.ownerId, scopeType: 'user' }]
    assert.deepEqual(card.basisScopes.map(({ scopeId, scopeType }) => ({ scopeId, scopeType })), askerOnly)
    assert.equal(await harness.readableBy(room, room.ownerId, card), true)
    assert.equal(await harness.readableBy(room, colleagueId, card), false)
    assert.deepEqual(posted.basisScopes.map(({ scopeId, scopeType }) => ({ scopeId, scopeType })), askerOnly)
    assert.equal(await harness.readableBy(room, colleagueId, posted), false)
    assert.ok(posted.rootMessageId, 'the agent answered in a reply thread under the question')
    assert.equal(card.rootMessageId, posted.rootMessageId)
  })
})
