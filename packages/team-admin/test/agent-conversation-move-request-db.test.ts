import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import { ensureSharedAgentDm } from '../src/agent-conversation.js'
import {
  MOVED_HERE_CARD_TEXT, announceConversationMove, keyedUuid, requestConversationMove,
  type ConversationMoveRequest, type MoveConversationActor,
} from '../src/agent-source-conversation.js'
import { createSourceTrigger, reportThreadOf, withSourceRoom, type SourceSeed } from './agent-source-conversation-fixture.js'

/**
 * The request both doors make (`requestConversationMove`,
 * docs/plans/2026-12-17-agent-conversation-organisation.md → D3): the move and
 * the destination's reference card in one transaction, a request key that makes
 * a retry write nothing new, and a room binding that undoes a move landing in
 * another DM.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const personOf = (seed: SourceSeed, userId = seed.personId, teamId = seed.teamId): MoveConversationActor =>
  ({ userId, organizationId: seed.organizationId, teamId })

const referenceCards = (prisma: PrismaClient, threadId: string) => prisma.message.findMany({
  where: { threadId, content: MOVED_HERE_CARD_TEXT }, select: { id: true, metadata: true, role: true },
})

runDatabaseTest('a keyed move to a new conversation opens it with one reference card, and its retry writes nothing',
  async () => {
    await withSourceRoom(async (prisma, seed) => {
      const trigger = await createSourceTrigger(prisma, seed, { name: 'Model review' })
      const request: ConversationMoveRequest = { actor: personOf(seed), from: { threadId: seed.chatId }, to: 'new',
        title: 'Model reviews', requestKey: 'message-1:args', room: { channelId: seed.dmId, agentId: seed.agentId } }
      const first = await requestConversationMove(prisma, request)
      assert.equal(first.kind, 'moved')
      if (first.kind !== 'moved') return
      assert.equal(first.repeated, false)
      assert.equal(first.threadId, keyedUuid('nessie:conversation-move:message-1:args'),
        'the key names the conversation, so a retry finds it')
      assert.deepEqual(first.moved.map((source) => [source.id, source.fromThreadId]), [[trigger.id, seed.chatId]])
      assert.equal(first.referenceCards.length, 1)
      const cards = await referenceCards(prisma, first.threadId)
      assert.equal(cards.length, 1)
      assert.equal(cards[0]!.role, 'assistant')
      assert.equal((cards[0]!.metadata as { conversationRef?: { threadId?: string } }).conversationRef?.threadId,
        seed.chatId, 'the card links the conversation the updates left')

      const retry = await requestConversationMove(prisma, request)
      assert.equal(retry.kind, 'moved')
      if (retry.kind !== 'moved') return
      assert.equal(retry.repeated, true)
      assert.equal(retry.threadId, first.threadId)
      assert.deepEqual(retry.moved.map((source) => source.id), [trigger.id], 'it reports what reports there now')
      assert.deepEqual(retry.referenceCards, [])
      assert.equal((await referenceCards(prisma, first.threadId)).length, 1, 'no second card')
      assert.equal(await prisma.thread.count({ where: { channelId: seed.dmId, title: 'Model reviews' } }), 1,
        'no second conversation')

      // An unkeyed repeat finds nothing left to move, rather than a second conversation.
      assert.deepEqual(await requestConversationMove(prisma, { ...request, requestKey: undefined }),
        { kind: 'refused', reason: 'nothing_to_move' })
    })
  })

runDatabaseTest('moving between the same two conversations again keeps their one reference card', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const first = await createSourceTrigger(prisma, seed, { name: 'First' })
    const second = await createSourceTrigger(prisma, seed, { name: 'Second' })
    const to = { threadId: seed.secondChatId }
    const once = await requestConversationMove(prisma, { actor: personOf(seed), from: { sourceIds: [first.id] }, to })
    assert.equal(once.kind === 'moved' ? once.referenceCards.length : -1, 1)
    const twice = await requestConversationMove(prisma, { actor: personOf(seed), from: { sourceIds: [second.id] }, to })
    assert.equal(twice.kind === 'moved' ? twice.referenceCards.length : -1, 0)
    assert.equal((await referenceCards(prisma, seed.secondChatId)).length, 1)
  })
})

runDatabaseTest('a move bound to one room that lands in another is undone and reads as not found', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const trigger = await createSourceTrigger(prisma, seed)
    const otherDm = await ensureSharedAgentDm(prisma, {
      agentId: seed.otherAgentId, agentName: 'Other', organizationId: seed.organizationId, projectId: seed.projectId,
      teamId: seed.teamId, userId: seed.personId,
    })
    const outcome = await requestConversationMove(prisma, { actor: personOf(seed), from: { threadId: seed.chatId },
      to: 'new', requestKey: 'message-2:args', room: { channelId: otherDm, agentId: seed.otherAgentId } })
    assert.deepEqual(outcome, { kind: 'refused', reason: 'not_found' })
    assert.equal((await reportThreadOf(prisma, trigger.id)).reportThreadId, null, 'the move rolled back')
    assert.equal(await prisma.thread.findUnique({ where: { id: keyedUuid('nessie:conversation-move:message-2:args') } }),
      null, 'and so did the conversation it opened')
  })
})

runDatabaseTest('another person, an organisation admin and the person in another team move nothing', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const trigger = await createSourceTrigger(prisma, seed)
    const actors: MoveConversationActor[] = [
      personOf(seed, seed.teammateId),
      { ...personOf(seed, seed.adminId), isOrganizationAdmin: true },
      personOf(seed, seed.personId, seed.otherTeamId),
    ]
    for (const actor of actors) {
      for (const to of ['new', { threadId: seed.secondChatId }] as const) {
        assert.deepEqual(await requestConversationMove(prisma, { actor, from: { threadId: seed.chatId }, to,
          requestKey: `${actor.userId}:${actor.teamId}` }), { kind: 'refused', reason: 'not_found' }, actor.userId)
      }
    }
    assert.equal((await reportThreadOf(prisma, trigger.id)).reportThreadId, null)
    assert.equal(await prisma.message.count({ where: { content: MOVED_HERE_CARD_TEXT } }), 0)
  })
})

runDatabaseTest('the announcement refreshes every conversation the move touched and posts its cards', async () => {
  await withSourceRoom(async (prisma, seed) => {
    await createSourceTrigger(prisma, seed)
    const outcome = await requestConversationMove(prisma, { actor: personOf(seed), from: { threadId: seed.chatId },
      to: { threadId: seed.secondChatId } })
    assert.equal(outcome.kind, 'moved')
    if (outcome.kind !== 'moved') return
    const sent: Array<{ event: string; threadId: string; scopes: unknown }> = []
    await announceConversationMove({
      publishWs: async (scopes, { event, data }) => {
        sent.push({ event, threadId: (data as { threadId: string }).threadId, scopes })
      },
    }, outcome)
    assert.deepEqual(sent.map(({ event, threadId }) => [event, threadId]).sort(), [
      ['conversation.updated', seed.chatId], ['conversation.updated', seed.secondChatId],
      ['message.new', seed.secondChatId],
    ].sort())
    assert.ok(sent.every(({ scopes }) => JSON.stringify(scopes) === JSON.stringify([{ kind: 'channel',
      channelId: seed.dmId }])), 'only the DM hears it')
  })
})
