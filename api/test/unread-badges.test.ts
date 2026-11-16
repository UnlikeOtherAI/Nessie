import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { loadChannelUnreadCount, loadUnreadCountsByThread, loadUnreadReplyCounts } from '@nessie/team-admin'
import { markThreadRead } from '../src/services/message-read-state.js'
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
})

databaseTest('the phone icon counts only the rooms the channel list shows', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const s = await seed(prisma, suffix)
  t.after(async () => {
    await prisma.organization.delete({ where: { id: s.organizationId } })
    await prisma.user.deleteMany({ where: { email: { contains: suffix } } })
    await prisma.$disconnect()
  })
  const badgeInput = { organizationId: s.organizationId, userId: s.outsiderId }
  const unreadIn = async (channelId: string): Promise<void> => {
    const thread = await prisma.thread.create({ data: { channelId } })
    await prisma.message.create({ data: {
      threadId: thread.id, role: 'user', userId: s.insiderId, content: 'Unread here',
    } })
  }
  await unreadIn(s.channelId)
  assert.equal(await loadPushBadgeCount(prisma, badgeInput), 1, 'the listed room counts')

  const deleted = await prisma.channel.create({ data: {
    label: `deleted-${suffix}`, slug: `d-${suffix.slice(0, 8)}`, organizationId: s.organizationId,
    projectId: s.projectId, teamId: s.teamId, type: 'standard', visibility: 'public', deletedAt: new Date(),
  } })
  const dashboard = await prisma.dashboard.create({ data: { organizationId: s.organizationId,
    projectId: s.projectId, title: 'Metrics', createdBy: s.insiderId, createdByType: 'user' } })
  const dashboardRoom = await prisma.channel.create({ data: {
    label: `dashboard-${suffix}`, organizationId: s.organizationId, projectId: s.projectId, teamId: s.teamId,
    type: 'standard', visibility: 'public', dashboardId: dashboard.id,
  } })
  const clientsRoom = await prisma.channel.create({ data: {
    label: `clients-${suffix}`, slug: `cl-${suffix.slice(0, 8)}`, organizationId: s.organizationId,
    teamId: s.teamId, visibility: 'public', systemChannelType: 'client_channel',
  } })
  for (const room of [deleted, dashboardRoom, clientsRoom]) await unreadIn(room.id)
  for (const room of [deleted, dashboardRoom, clientsRoom]) {
    await prisma.channelMember.create({ data: { channelId: room.id, userId: s.outsiderId } })
  }

  assert.equal(await loadPushBadgeCount(prisma, badgeInput), 1,
    'deleted, dashboard and Clients rooms leave the icon as they leave the menu')
})
