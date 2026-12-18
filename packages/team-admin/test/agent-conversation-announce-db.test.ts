import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import {
  announceConversationPlaces, announceFirstVisibleMessage, triggerConversationPlace,
} from '../src/agent-conversation-announce.js'
import { createSourceTrigger, withSourceRoom } from './agent-source-conversation-fixture.js'

/**
 * Open screens learn when an agent DM's list of conversations changed
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → Doors,
 * "Realtime"): a bound or report conversation's first visible message, and a
 * trigger reporting into the DM being created, edited, retired or deleted. One
 * content-free `conversation.updated` on the room's scope, never for a room
 * that is not an agent DM, never twice for one conversation, and never a throw.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Published = { scopes: unknown; event: string; data: unknown }
const recorder = () => {
  const published: Published[] = []
  return { published, realtime: { publishWs: async (scopes: unknown, input: { data: unknown; event: string }) => {
    published.push({ scopes, ...input })
    return input
  } } }
}

runDatabaseTest('a reported conversation is announced at its first visible message, and only then', async () => {
  await withSourceRoom(async (prisma, seed) => {
    await createSourceTrigger(prisma, seed, { targetThreadId: seed.chatId, reportThreadId: seed.secondChatId })
    const { published, realtime } = recorder()
    const since = new Date(Date.now() - 1_000)
    const say = (threadId: string, role: 'assistant' | 'system', at: Date) =>
      prisma.message.create({ data: { threadId, role, content: 'news', createdAt: at } })

    await announceFirstVisibleMessage(prisma, realtime, { threadId: seed.secondChatId, since })
    assert.deepEqual(published, [], 'nothing said yet')
    // An internal kickoff is not something a person sees.
    await say(seed.secondChatId, 'system', new Date())
    await announceFirstVisibleMessage(prisma, realtime, { threadId: seed.secondChatId, since })
    assert.deepEqual(published, [], 'a system kickoff is not visible')

    const first = new Date()
    await say(seed.secondChatId, 'assistant', first)
    await announceFirstVisibleMessage(prisma, realtime, { threadId: seed.secondChatId, since })
    assert.deepEqual(published, [{ scopes: [{ kind: 'channel', channelId: seed.dmId }], event: 'conversation.updated',
      data: { agentId: seed.agentId, channelId: seed.dmId, threadId: seed.secondChatId } }])

    // Later work in a conversation already spoken in is not its first message.
    await say(seed.secondChatId, 'assistant', new Date(first.getTime() + 2_000))
    await announceFirstVisibleMessage(prisma, realtime,
      { threadId: seed.secondChatId, since: new Date(first.getTime() + 1_000) })
    assert.equal(published.length, 1, 'a second message announces nothing')

    // A DM conversation nothing reports into any more (its source moved or retired while the run wrote) is
    // still listed at its first message; a project room's thread is no DM list's news.
    await say(seed.chatId, 'assistant', new Date(first.getTime() + 2_000))
    await announceFirstVisibleMessage(prisma, realtime,
      { threadId: seed.chatId, since: new Date(first.getTime() + 1_000) })
    assert.equal(published.length, 2)
    assert.deepEqual(published[1]?.data, { agentId: seed.agentId, channelId: seed.dmId, threadId: seed.chatId })
    await createSourceTrigger(prisma, seed, { targetChannelId: seed.roomId, targetThreadId: seed.roomThreadId })
    await say(seed.roomThreadId, 'assistant', new Date())
    await announceFirstVisibleMessage(prisma, realtime, { threadId: seed.roomThreadId, since })
    assert.equal(published.length, 2, 'another room announces nothing')
  })
})

runDatabaseTest('a trigger\'s agent-DM conversation is announced once, and a failure never throws', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const reporting = await createSourceTrigger(prisma, seed,
      { targetThreadId: seed.chatId, reportThreadId: seed.secondChatId })
    const atTarget = await createSourceTrigger(prisma, seed, { targetThreadId: seed.chatId })
    const inRoom = await createSourceTrigger(prisma, seed,
      { targetChannelId: seed.roomId, targetThreadId: seed.roomThreadId })

    const place = await triggerConversationPlace(prisma, reporting.id)
    assert.deepEqual(place, { agentId: seed.agentId, channelId: seed.dmId, threadId: seed.secondChatId },
      'the report conversation, not the target')
    assert.deepEqual(await triggerConversationPlace(prisma, atTarget.id),
      { agentId: seed.agentId, channelId: seed.dmId, threadId: seed.chatId })
    assert.equal(await triggerConversationPlace(prisma, inRoom.id), null, 'a project room is no agent DM')
    assert.equal(await triggerConversationPlace(prisma, randomUUID()), null, 'a deleted trigger has no place')

    const { published, realtime } = recorder()
    await announceConversationPlaces(realtime, [place, null, place])
    assert.equal(published.length, 1, 'one event per conversation')
    await announceConversationPlaces({ publishWs: async () => { throw new Error('socket down') } }, [place])
  })
})
