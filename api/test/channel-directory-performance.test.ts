import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient, type Prisma } from '@prisma/client'
import { TicketWorkThreadEventSchema } from '@nessie/schemas'
import { loadLastMessageAtByChannel, loadLastMessageAtByThread, loadUnreadCountsByThread, mapChannelRecord } from '@nessie/team-admin'
import { listChannelsForUser } from '../src/services/channels.js'
import { seed } from './disclosure-read-fixtures.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const ticketKinds = new Set<string>(TicketWorkThreadEventSchema.options.map((option) => option.shape.kind.value))

databaseTest('bounded unread tails match exhaustive root cursors, including ties and older overrides', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const s = await seed(prisma, suffix)
  t.after(async () => {
    await prisma.organization.delete({ where: { id: s.organizationId } })
    await prisma.user.deleteMany({ where: { email: { contains: suffix } } })
    await prisma.$disconnect()
  })
  const threads = [s.threadId]
  for (let index = 0; index < 2; index++) threads.push((await prisma.thread.create({ data: {
    channelId: s.channelId, agentId: s.agentId,
  } })).id)
  const start = Date.parse('2026-10-16T09:00:00Z')
  const at = (index: number) => new Date(start + Math.floor(index / 3))
  const roots = threads.flatMap((threadId) => Array.from({ length: 10 }, (_, index) => ({
    id: randomUUID(), threadId, role: 'user', userId: s.insiderId, content: 'Root', createdAt: at(index),
  })))
  await prisma.message.createMany({ data: roots })
  const messages: Prisma.MessageCreateManyInput[] = []
  for (const threadId of threads) for (let index = 0; index < 1000; index++) {
    const root = roots.filter((row) => row.threadId === threadId)[index % 10]!
    messages.push({ id: randomUUID(), threadId, rootMessageId: index % 11 ? root.id : null,
      createdAt: at(index), content: 'Synthetic history', deletedAt: index % 29 === 0 ? at(index) : null,
      role: index % 19 === 0 || index % 23 === 0 ? 'system' : index % 17 === 0 ? 'user' : 'assistant',
      userId: index % 17 === 0 ? s.outsiderId : null,
      metadata: index % 23 === 0 ? { ticketWorkEvent: { kind: 'woken' } } : {},
    })
  }
  await prisma.message.createMany({ data: messages })
  await prisma.threadReadState.createMany({ data: threads.slice(1).map((threadId) => ({
    threadId, userId: s.outsiderId, lastReadAt: at(960),
  })) })
  const overrides = roots.filter((root) => root.threadId === threads[2]).map((root, index) => ({
    rootMessageId: root.id, userId: s.outsiderId,
    // Older root overrides must still expose unread replies before the
    // thread watermark. Null ids keep the deployed timestamp-only semantics.
    lastReadAt: at(index % 2 ? 500 : 990),
    lastReadMessageId: index % 3 === 0 ? root.id : index % 3 === 1 ? null
      : messages.find((message) => message.threadId === threads[2] && message.rootMessageId === root.id)!.id,
  }))
  await prisma.messageConversationReadState.createMany({ data: overrides })
  const all = await prisma.message.findMany({ where: { threadId: { in: threads } } })
  const threadStates = await prisma.threadReadState.findMany({ where: { userId: s.outsiderId, threadId: { in: threads } } })
  const rootStates = new Map(overrides.map((state) => [state.rootMessageId, state]))
  const oracle = new Map(threads.map((threadId) => [threadId, all.filter((message) => {
    if (message.threadId !== threadId || message.deletedAt || message.userId === s.outsiderId) return false
    const event = (message.metadata as { ticketWorkEvent?: { kind?: string } })?.ticketWorkEvent?.kind
    if (message.role === 'system' && !ticketKinds.has(event ?? '')) return false
    const root = rootStates.get(message.rootMessageId ?? message.id)
    const cursor = root?.lastReadAt ?? threadStates.find((state) => state.threadId === threadId)?.lastReadAt
    if (!cursor || message.createdAt > cursor) return true
    return message.createdAt.getTime() === cursor.getTime() && message.rootMessageId !== null
      && root !== undefined && root.lastReadMessageId !== null && (
        root.lastReadMessageId === message.rootMessageId || message.id > root.lastReadMessageId!)
  }).length]))
  assert.deepEqual(await loadUnreadCountsByThread(prisma, threads, s.outsiderId), oracle)
  const byThread = await loadLastMessageAtByThread(prisma, threads)
  for (const id of threads) assert.equal(byThread.get(id), new Date(Math.max(...all
    .filter((message) => message.threadId === id).map((message) => message.createdAt.getTime()))).toISOString())
  const newest = await prisma.message.create({ data: {
    threadId: threads[2]!, role: 'system', content: '', deletedAt: at(2000), createdAt: at(2000),
  } })
  assert.equal((await loadLastMessageAtByChannel(prisma, [s.channelId], { includeDeleted: true })).get(s.channelId),
    newest.createdAt.toISOString(), 'deleted/system messages retain channel activity')
  const [listed] = await listChannelsForUser(prisma, s.outsiderId, s.organizationId, { selectedTeamId: s.teamId })
  const channel = await prisma.channel.findUniqueOrThrow({ where: { id: s.channelId } })
  const detail = await mapChannelRecord(prisma, channel, s.outsiderId)
  assert.equal(detail.lastMessageAt, listed?.lastMessageAt, 'detail includes conversation activity, exactly as the directory')
  assert.equal(detail.unreadCount, listed?.unreadCount)
})
