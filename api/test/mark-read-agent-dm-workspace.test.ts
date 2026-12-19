import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { loadUnreadCountsByThread } from '@nessie/team-admin'

import { markUnreadChannelMessagesRead } from '../src/services/unread-direct-messages.js'
import { withSourceRoom } from '../../packages/team-admin/test/agent-source-conversation-fixture.js'

/**
 * "One place counts" (docs/plans/2026-12-17-agent-conversation-organisation.md):
 * marking an agent DM read marks what the room counts. Its workspace threads
 * keep their own unread until they are opened or named.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('marking an agent DM read leaves its workspace threads unread', async () => {
  await withSourceRoom(async (prisma, seed) => {
    await prisma.agent.update({ where: { id: seed.agentId }, data: { teamId: seed.teamId } })
    await prisma.teamMember.create({ data: { teamId: seed.teamId, userId: seed.personId, role: 'member' } })
    const workspace = await prisma.thread.create({ data: { channelId: seed.dmId, agentId: seed.agentId,
      metadata: { triggerId: randomUUID(), taskId: randomUUID() } } })
    for (const threadId of [seed.chatId, workspace.id]) {
      await prisma.message.create({ data: { threadId, role: 'assistant', content: 'news' } })
    }
    const viewer = { organizationId: seed.organizationId, teamId: seed.teamId, userId: seed.personId }
    const unread = async () => loadUnreadCountsByThread(prisma, [seed.chatId, workspace.id], seed.personId)

    assert.deepEqual(await markUnreadChannelMessagesRead(prisma, viewer, { channelIds: [seed.dmId] }), [seed.chatId])
    assert.equal((await unread()).get(seed.chatId) ?? 0, 0)
    assert.equal((await unread()).get(workspace.id), 1, 'the workspace keeps its own unread')

    assert.deepEqual(await markUnreadChannelMessagesRead(prisma, viewer, {
      channelIds: [seed.dmId], threadId: workspace.id,
    }), [workspace.id], 'naming the workspace marks it')
    assert.equal((await unread()).get(workspace.id) ?? 0, 0)
  })
})
