import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { loadChannelUnreadCount, loadUnreadReplyCounts, type LivePersonDisplayResolver } from '@nessie/team-admin'

import {
  markFollowedThreadsRead,
  markRoomRead,
  WIDE_READ_CONVERSATION_LIMIT,
} from '../src/services/room-read.js'
import { listThreadActivity } from '../src/services/thread-activity.js'
import { seed } from './disclosure-read-fixtures.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

// Names are display data read from the live roster; these tests are not about them.
const personDisplays = { resolve: async () => [] } as unknown as LivePersonDisplayResolver

/**
 * A room's badge counts every thread in it: its main chat, every reply thread
 * under it and every conversation with an agent inside the room. "Mark as
 * read" on the room clears all of it that the person may read, and nothing a
 * disclosure basis withholds from them.
 */
databaseTest('marking a room read clears its threads and reply threads, and nothing withheld', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const s = await seed(prisma, suffix)
  t.after(async () => {
    await prisma.organization.delete({ where: { id: s.organizationId } })
    await prisma.user.deleteMany({ where: { email: { contains: suffix } } })
    await prisma.$disconnect()
  })
  const at = new Date('2026-11-16T09:00:00Z')
  const later = (seconds: number) => new Date(at.getTime() + seconds * 1000)
  const post = (data: { threadId: string; rootMessageId?: string; content: string; createdAt: Date }) =>
    prisma.message.create({ data: { role: 'assistant', agentId: s.agentId, ...data } })

  const rootA = await post({ threadId: s.threadId, content: 'Main chat question', createdAt: at })
  await post({ threadId: s.threadId, rootMessageId: rootA.id, content: 'Reply', createdAt: later(1) })
  const rootW = await post({ threadId: s.threadId, content: 'Shared root', createdAt: later(2) })
  // Written from the insider's own sources: the outsider is shown a placeholder.
  await prisma.message.create({ data: {
    threadId: s.threadId, rootMessageId: rootW.id, role: 'assistant', agentId: s.agentId,
    content: 'Private answer', createdAt: later(3),
    basisScopes: { create: { organizationId: s.organizationId, scopeType: 'user', scopeId: s.insiderId } },
  } })
  const conversation = await prisma.thread.create({
    data: { channelId: s.channelId, agentId: s.agentId, title: 'A job' },
  })
  const jobRoot = await post({ threadId: conversation.id, content: 'Job started', createdAt: later(4) })
  await post({ threadId: conversation.id, rootMessageId: jobRoot.id, content: 'Job step', createdAt: later(5) })
  // Another room the outsider is in: its badge is not this room's.
  const otherRoom = await prisma.channel.create({ data: {
    label: `o-${suffix}`, slug: `o-${suffix.slice(0, 8)}`, organizationId: s.organizationId,
    projectId: s.projectId, teamId: s.teamId, type: 'standard', visibility: 'public',
    members: { create: [{ userId: s.outsiderId }] },
  } })
  const otherThread = await prisma.thread.create({ data: { channelId: otherRoom.id } })
  await post({ threadId: otherThread.id, content: 'Elsewhere', createdAt: later(6) })

  const reader = { organizationId: s.organizationId, teamId: s.teamId, userId: s.outsiderId }
  assert.equal(await loadChannelUnreadCount(prisma, s.channelId, s.outsiderId), 6)

  assert.equal(await markRoomRead(prisma, s.channelId, { ...reader, teamId: randomUUID() }), null,
    'a room is found only inside the selected team')

  const result = await markRoomRead(prisma, s.channelId, reader)
  assert.ok(result)
  assert.equal(result.complete, true)
  assert.deepEqual(new Set(result.threadIds), new Set([s.threadId, conversation.id]))
  assert.equal(await loadChannelUnreadCount(prisma, s.channelId, s.outsiderId), 1,
    'only the reply the outsider may not read is left')
  assert.equal((await loadUnreadReplyCounts(prisma, [rootW.id], s.outsiderId)).get(rootW.id), 1)
  assert.equal(await loadChannelUnreadCount(prisma, otherRoom.id, s.outsiderId), 1)

  // The insider may read everything, so the same press clears the room for them.
  await markRoomRead(prisma, s.channelId, { ...reader, userId: s.insiderId })
  assert.equal(await loadChannelUnreadCount(prisma, s.channelId, s.insiderId), 0)
})

databaseTest('a room with more reply threads than one call reads says so, and the next call finishes', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const s = await seed(prisma, suffix)
  t.after(async () => {
    await prisma.organization.delete({ where: { id: s.organizationId } })
    await prisma.user.deleteMany({ where: { email: { contains: suffix } } })
    await prisma.$disconnect()
  })
  const at = new Date('2026-11-16T09:00:00Z')
  const roots = Array.from({ length: WIDE_READ_CONVERSATION_LIMIT + 1 }, (_, index) => ({
    id: randomUUID(), threadId: s.threadId, role: 'assistant' as const, agentId: s.agentId,
    content: `Root ${index}`, createdAt: new Date(at.getTime() + index * 1000),
  }))
  await prisma.message.createMany({ data: roots })
  await prisma.message.createMany({ data: roots.map((root) => ({
    threadId: s.threadId, rootMessageId: root.id, role: 'assistant' as const, agentId: s.agentId,
    content: 'Reply', createdAt: new Date(root.createdAt.getTime() + 500),
  })) })
  const reader = { organizationId: s.organizationId, teamId: s.teamId, userId: s.outsiderId }

  const first = await markRoomRead(prisma, s.channelId, reader)
  assert.equal(first?.complete, false)
  assert.equal(await loadChannelUnreadCount(prisma, s.channelId, s.outsiderId), 1,
    'the oldest reply thread waits for the next call')
  const second = await markRoomRead(prisma, s.channelId, reader)
  assert.equal(second?.complete, true)
  assert.equal(await loadChannelUnreadCount(prisma, s.channelId, s.outsiderId), 0)
})

databaseTest('Mark all read in Threads clears what the inbox lists and keeps a withheld reply unread', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const s = await seed(prisma, suffix)
  t.after(async () => {
    await prisma.organization.delete({ where: { id: s.organizationId } })
    await prisma.user.deleteMany({ where: { email: { contains: suffix } } })
    await prisma.$disconnect()
  })
  const at = new Date('2026-11-16T09:00:00Z')
  const root = (content: string, seconds: number) => prisma.message.create({ data: {
    threadId: s.threadId, role: 'user', userId: s.outsiderId, content, createdAt: new Date(at.getTime() + seconds * 1000),
  } })
  const asked = await root('First question', 0)
  const second = await root('Second question', 1)
  const shared = await root('Third question', 2)
  await prisma.message.createMany({ data: [
    { threadId: s.threadId, rootMessageId: asked.id, role: 'assistant', agentId: s.agentId,
      content: 'Answer 1', createdAt: new Date(at.getTime() + 10_000) },
    { threadId: s.threadId, rootMessageId: second.id, role: 'assistant', agentId: s.agentId,
      content: 'Answer 2', createdAt: new Date(at.getTime() + 11_000) },
  ] })
  await prisma.message.create({ data: {
    threadId: s.threadId, rootMessageId: shared.id, role: 'assistant', agentId: s.agentId,
    content: 'Private answer', createdAt: new Date(at.getTime() + 12_000),
    basisScopes: { create: { organizationId: s.organizationId, scopeType: 'user', scopeId: s.insiderId } },
  } })
  await prisma.messageThreadFollow.createMany({ data: [asked, second, shared].map((message) => ({
    rootMessageId: message.id, userId: s.outsiderId,
  })) })
  const reader = { organizationId: s.organizationId, teamId: s.teamId, userId: s.outsiderId }
  const inbox = () => listThreadActivity(prisma, { ...reader, personDisplays })
  assert.equal((await inbox()).data.unreadTotal, 2, 'the withheld reply is not listed')

  const result = await markFollowedThreadsRead(prisma, reader, personDisplays)
  assert.equal(result.complete, true)
  assert.deepEqual(result.threadIds, [s.threadId])
  assert.equal((await inbox()).data.unreadTotal, 0)
  const replies = await loadUnreadReplyCounts(prisma, [asked.id, second.id, shared.id], s.outsiderId)
  assert.equal(replies.get(asked.id) ?? 0, 0)
  assert.equal(replies.get(second.id) ?? 0, 0)
  assert.equal(replies.get(shared.id), 1, 'a reply the reader may not read is never acknowledged')
})
