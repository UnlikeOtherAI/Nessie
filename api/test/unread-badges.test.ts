import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { loadChannelUnreadCount, loadUnreadCountsByThread } from '@nessie/team-admin'
import { loadUnreadReplyCounts } from '@nessie/team-admin/feed-visibility'
import { markThreadRead } from '../src/services/message-read-state.js'
import { listUnreadChannelMessages, markUnreadChannelMessagesRead } from '../src/services/unread-direct-messages.js'
import { listThreadMessages } from '../src/services/message-read-model.js'
import { seed } from './disclosure-read-fixtures.js'
import { loadPushBadgeCount } from '../../worker/src/control/push-badge.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('chat reads leave badges only on live unread replies and clear only the opened thread', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const s = await seed(prisma, suffix)
  t.after(async () => {
    await prisma.organization.delete({ where: { id: s.organizationId } })
    await prisma.user.deleteMany({ where: { email: { contains: suffix } } })
    await prisma.$disconnect()
  })
  const at = new Date('2026-09-30T10:00:00Z')
  const member = { userId: s.outsiderId, channelId: s.channelId }
  await prisma.channelMember.update({ where: { channelId_userId: member }, data: {
    createdAt: new Date(at.getTime() - 1000),
  } })
  const rootA = await prisma.message.create({ data: {
    id: 'ffffffff' + randomUUID().slice(8),
    threadId: s.threadId, role: 'user', userId: s.insiderId, content: 'Root A', createdAt: at, replyCount: 2,
  } })
  const rootB = await prisma.message.create({ data: {
    id: 'ffffffff' + randomUUID().slice(8),
    threadId: s.threadId, role: 'user', userId: s.insiderId, content: 'Root B', createdAt: at, replyCount: 1,
  } })
  // Every reply ties its root's timestamp; UUID ordering cannot stand in for
  // whether the person actually opened the reply conversation.
  const replies = await Promise.all([rootA, rootA, rootB].map((root) => prisma.message.create({ data: {
    id: '00000000' + randomUUID().slice(8),
    threadId: s.threadId, rootMessageId: root.id, role: 'assistant', agentId: s.agentId,
    content: 'Visible reply', createdAt: at,
  } })))
  await prisma.message.createMany({ data: [
    { threadId: s.threadId, rootMessageId: rootA.id, role: 'system', content: 'Hidden kickoff', createdAt: at },
    { threadId: s.threadId, role: 'system', content: 'Another hidden kickoff', createdAt: at },
    { threadId: s.threadId, role: 'user', userId: s.outsiderId, content: 'Own message', createdAt: at },
    { threadId: s.threadId, role: 'assistant', content: '', deletedAt: at, createdAt: at },
    { threadId: s.threadId, role: 'system', content: '', createdAt: at,
      metadata: { ticketWorkEvent: { kind: 'woken' } } },
  ] })
  const counts = () => loadUnreadCountsByThread(prisma, [s.threadId], s.outsiderId)
  assert.equal((await counts()).get(s.threadId), 6, 'two roots, three replies and one visible ticket event')
  const badgeInput = { organizationId: s.organizationId, userId: s.outsiderId }
  assert.equal(await loadChannelUnreadCount(prisma, s.channelId, s.outsiderId), 6)
  assert.equal(await loadPushBadgeCount(prisma, badgeInput), 6)
  const input = { threadId: s.threadId, userId: s.outsiderId, organizationId: s.organizationId }
  await markThreadRead(prisma, input)
  assert.equal((await counts()).get(s.threadId), 3, 'opening the chat never reads a collapsed reply thread')
  const page = await listThreadMessages(prisma, s.threadId, {
    viewerUserId: s.outsiderId, organizationId: s.organizationId,
  })
  assert.equal(page.data.find((row) => row.id === rootA.id)?.unreadReplyCount, 2)
  assert.equal(page.data.find((row) => row.id === rootB.id)?.unreadReplyCount, 1)
  const [first, latest] = replies.slice(0, 2).sort((a, b) => a.id.localeCompare(b.id))
  await markThreadRead(prisma, { ...input, rootMessageId: rootA.id, lastReadMessageId: first.id })
  assert.equal((await loadUnreadReplyCounts(prisma, [rootA.id], s.outsiderId)).get(rootA.id), 1,
    'a later message with a tied timestamp remains unread')
  await markThreadRead(prisma, { ...input, rootMessageId: rootA.id, lastReadMessageId: latest.id })
  assert.equal((await counts()).get(s.threadId), 1, 'only the unopened sibling remains')
  await markThreadRead(prisma, { ...input, rootMessageId: rootA.id, lastReadMessageId: first.id })
  await markThreadRead(prisma, input)
  assert.equal((await counts()).get(s.threadId), 1, 'reopening the main chat preserves the completed reply cursor')
  await markThreadRead(prisma, { ...input, rootMessageId: rootB.id })
  assert.equal((await counts()).get(s.threadId), 0)
  assert.equal(await loadChannelUnreadCount(prisma, s.channelId, s.outsiderId), 0)
  assert.equal(await loadPushBadgeCount(prisma, badgeInput), 0)
  const rootMark = { ...input, rootMessageId: rootA.id, lastReadMessageId: rootA.id, unread: true as const }
  assert.equal(await markThreadRead(prisma, rootMark), true)
  await markThreadRead(prisma, { ...input, preserveUnreadMarks: true })
  assert.equal(await loadChannelUnreadCount(prisma, s.channelId, s.outsiderId), 1)
  await markThreadRead(prisma, input)
  assert.equal(await loadChannelUnreadCount(prisma, s.channelId, s.outsiderId), 0)
  const manual = { ...input, rootMessageId: rootA.id, lastReadMessageId: first.id, unread: true as const }
  assert.equal(await markThreadRead(prisma, manual), true)
  assert.equal(await markThreadRead(prisma, manual), true)
  assert.equal(await loadChannelUnreadCount(prisma, s.channelId, s.outsiderId), 1)
  await markThreadRead(prisma, input)
  await markThreadRead(prisma, { ...input, rootMessageId: rootA.id, preserveUnreadMarks: true })
  assert.equal(await loadChannelUnreadCount(prisma, s.channelId, s.outsiderId), 1)
  await markThreadRead(prisma, { ...input, rootMessageId: rootA.id, lastReadMessageId: latest.id })
  assert.equal(await loadChannelUnreadCount(prisma, s.channelId, s.outsiderId), 0)
  await prisma.message.update({ where: { id: rootA.id }, data: { content: '', deletedAt: at } })
  const later = await prisma.message.create({ data: {
    threadId: s.threadId, rootMessageId: rootA.id, role: 'assistant', content: 'Reply under tombstone',
    createdAt: new Date(at.getTime() + 1000),
  } })
  assert.equal((await counts()).get(s.threadId), 1)
  assert.equal(await markThreadRead(prisma, { ...input, rootMessageId: rootA.id, lastReadMessageId: later.id }), true)
  assert.equal((await counts()).get(s.threadId), 0, 'live replies under a tombstoned root can still be read')
  const legacyThread = await prisma.thread.create({ data: { channelId: s.channelId } })
  const legacyRoot = await prisma.message.create({ data: {
    threadId: legacyThread.id, role: 'user', userId: s.insiderId, content: 'Already read root', createdAt: at,
  } })
  await prisma.message.create({ data: {
    threadId: legacyThread.id, rootMessageId: legacyRoot.id, role: 'assistant', content: 'Already read reply',
    createdAt: at,
  } })
  await prisma.threadReadState.create({ data: {
    threadId: legacyThread.id, userId: s.outsiderId, lastReadAt: at,
  } })
  await markThreadRead(prisma, { ...input, threadId: legacyThread.id })
  assert.equal(await loadChannelUnreadCount(prisma, s.channelId, s.outsiderId), 0,
    'the legacy timestamp baseline cannot become new unread activity when the main chat opens')
  await prisma.message.create({ data: { threadId: s.threadId, role: 'assistant', content: 'Before leaving' } })
  assert.equal(await loadChannelUnreadCount(prisma, s.channelId, s.outsiderId), 1)
  await prisma.channelMember.delete({ where: { channelId_userId: member } })
  const viewer = { ...badgeInput, teamId: s.teamId }
  assert.deepEqual(await listUnreadChannelMessages(prisma, viewer), [])
  assert.deepEqual(await listUnreadChannelMessages(prisma, viewer, s.channelId), [])
  assert.equal((await counts()).size, 0)
  assert.equal(await loadChannelUnreadCount(prisma, s.channelId, s.outsiderId), 0)
  assert.equal((await loadUnreadReplyCounts(prisma, [rootA.id], s.outsiderId)).size, 0)
  assert.equal(await loadPushBadgeCount(prisma, badgeInput), 0)
  await prisma.channelMember.create({ data: member })
  assert.equal(await loadChannelUnreadCount(prisma, s.channelId, s.outsiderId), 0)
  const newReply = await prisma.message.create({ data: {
    threadId: s.threadId, rootMessageId: rootA.id, role: 'assistant', content: 'After rejoining',
  } })
  assert.equal((await loadUnreadReplyCounts(prisma, [rootA.id], s.outsiderId)).get(rootA.id), 1)
  assert.equal(await loadChannelUnreadCount(prisma, s.channelId, s.outsiderId), 1)
  assert.equal(await loadPushBadgeCount(prisma, badgeInput), 1)
  assert.equal((await listUnreadChannelMessages(prisma, viewer))[0]?.latestMessage.content, newReply.content)
  const sibling = await prisma.message.create({ data: {
    threadId: legacyThread.id, role: 'assistant', content: 'Unread in a sibling conversation',
  } })
  assert.equal(await markThreadRead(prisma, manual), true)
  assert.deepEqual(await markUnreadChannelMessagesRead(prisma, viewer, {
    channelIds: [s.channelId], threadId: s.threadId,
  }), [s.threadId])
  assert.equal(await loadChannelUnreadCount(prisma, s.channelId, s.outsiderId), 1)
  assert.equal((await listUnreadChannelMessages(prisma, viewer))[0]?.latestMessage.content, sibling.content)
  assert.deepEqual(await markUnreadChannelMessagesRead(prisma, viewer, { channelIds: [s.channelId] }), [legacyThread.id])
  assert.equal(await loadChannelUnreadCount(prisma, s.channelId, s.outsiderId), 0)
  assert.deepEqual(await listUnreadChannelMessages(prisma, viewer), [])
  assert.deepEqual(await markUnreadChannelMessagesRead(prisma, viewer, {}), [])

})
