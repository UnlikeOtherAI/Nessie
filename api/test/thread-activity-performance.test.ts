import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { resolveDisclosureViewer } from '@nessie/runtime'
import { buildAccessibleThreadWhere } from '@nessie/team-admin'

import { listThreadActivity, summarizeThreadActivity } from '../src/services/thread-activity.js'
import { summarizeUnreadDirectMessages } from '../src/services/unread-direct-message-summary.js'
import { exhaustiveThreadActivity } from './support/thread-activity-exhaustive-oracle.js'
import { seedThreadActivityPerformance } from './support/thread-activity-performance-fixture.js'
import { evaluateMessageReadAccess } from '../src/services/message-read-access.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const exhaustiveDirectMessageCount = async (
  prisma: PrismaClient, input: { organizationId: string; teamId: string; userId: string },
) => {
  const threads = await prisma.thread.findMany({
    where: { AND: [buildAccessibleThreadWhere(input), { channel: { type: 'dm', archivedAt: null } }] },
    include: { readStates: { where: { userId: input.userId } } },
  })
  const messages = await prisma.message.findMany({ where: { threadId: { in: threads.map((thread) => thread.id) } },
    include: { basisScopes: true, disclosureSources: true } })
  const states = await prisma.messageConversationReadState.findMany({ where: { userId: input.userId,
    rootMessage: { threadId: { in: threads.map((thread) => thread.id) } } } })
  const viewer = await resolveDisclosureViewer(prisma, input.organizationId, input.userId, {
    teamId: input.teamId, requiredScopes: messages.flatMap((message) => message.basisScopes),
  })
  const channels = new Set<string>()
  for (const message of messages) {
    if (message.deletedAt || message.role === 'system' || message.userId === input.userId) continue
    const thread = threads.find((row) => row.id === message.threadId)!
    const state = states.find((row) => row.rootMessageId === (message.rootMessageId ?? message.id))
    const watermark = state?.lastReadAt ?? thread.readStates[0]?.lastReadAt
    const unread = !watermark || message.createdAt > watermark || (message.rootMessageId !== null
      && state && message.createdAt.getTime() === state.lastReadAt.getTime()
      && (state.lastReadMessageId === message.rootMessageId || message.id > (state.lastReadMessageId ?? '')))
    if (unread && (await evaluateMessageReadAccess(prisma, {
      channelId: thread.channelId, message, organizationId: input.organizationId, viewer,
    })).readable) channels.add(thread.channelId)
  }
  return channels.size
}
const comparable = (result: Awaited<ReturnType<typeof exhaustiveThreadActivity>>) => ({
  unreadTotal: result.data.unreadTotal,
  items: result.data.items.map((row) => ({
    root: row.rootMessageId, latest: row.latestReply.id, count: row.replyCount, unread: row.unread,
  })),
  meta: result.meta,
})

databaseTest('bounded Threads pages match an independent exhaustive disclosure oracle', { timeout: 180_000 }, async (t) => {
  const prisma = new PrismaClient()
  const fixture = await seedThreadActivityPerformance(prisma)
  t.after(async () => { await fixture.cleanup(); await prisma.$disconnect() })
  for (const userId of fixture.users.map((user) => user.id)) {
    assert.equal((await summarizeUnreadDirectMessages(prisma, { ...fixture.input, userId })).unreadTotal,
      await exhaustiveDirectMessageCount(prisma, { ...fixture.input, userId }))
    for (const limit of [1, 25]) {
      const input = { ...fixture.input, userId, limit }
      let cursor: string | undefined
      const seen = new Set<string>()
      do {
        const expected = await exhaustiveThreadActivity(prisma, { ...input, cursor })
        const actual = await listThreadActivity(prisma, { ...input, cursor })
        assert.deepEqual(comparable(actual), comparable(expected))
        for (const row of actual.data.items) {
          assert.equal(seen.has(row.rootMessageId), false)
          seen.add(row.rootMessageId)
          assert.ok(row.recentReplies.length <= 3)
          assert.equal(row.root.attachmentCount, 0)
          assert.equal(row.root.replyCount, row.replyCount)
          assert.equal(row.root.role, 'user')
          for (const reply of row.recentReplies) {
            assert.equal(reply.restricted, undefined)
            assert.equal(reply.deletedAt, null)
            assert.notEqual(reply.role, 'system')
            if (userId === fixture.input.userId) assert.equal(fixture.hiddenIds.has(reply.id), false)
          }
          const sorted = row.recentReplies.slice().sort((a, b) =>
            a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
          assert.deepEqual(row.recentReplies, sorted)
        }
        cursor = actual.meta.nextCursor ?? undefined
        // The 1-row case covers the boundary and a subsequent page. Full
        // traversal uses 25, keeping the exhaustive reference intentionally small.
        if (limit === 1 && seen.size === 2) break
      } while (cursor)
    }
  }
  const ownLatest = (await listThreadActivity(prisma, fixture.input)).data.items
    .find((item) => item.rootMessageId === fixture.rootIds[6])!
  assert.ok(ownLatest.recentReplies.every((reply) => reply.userId === fixture.input.userId))
  assert.equal(ownLatest.recentReplies.some((reply) => reply.id === ownLatest.latestReply.id), false)
  assert.ok(ownLatest.latestReply.content.length > 0, 'the separate latest external reply retains its real body')
  const first = await listThreadActivity(prisma, { ...fixture.input, limit: 1 })
  const row = first.data.items[0]!
  await prisma.messageConversationReadState.create({ data: {
    rootMessageId: row.rootMessageId, userId: fixture.input.userId,
    lastReadAt: new Date(row.latestReply.createdAt), lastReadMessageId: row.latestReply.id,
  } })
  for (const unreadOnly of [false, true]) {
    const input = { ...fixture.input, unreadOnly }
    assert.deepEqual(comparable(await listThreadActivity(prisma, input)),
      comparable(await exhaustiveThreadActivity(prisma, input)))
  }
  assert.equal((await summarizeUnreadDirectMessages(prisma, fixture.input)).unreadTotal,
    await exhaustiveDirectMessageCount(prisma, fixture.input))
  await prisma.channelMember.updateMany({ where: { userId: fixture.input.userId,
    channelId: { in: fixture.channels.map((channel) => channel.id) } }, data: { muted: true } })
  assert.deepEqual(comparable(await listThreadActivity(prisma, fixture.input)),
    comparable(await exhaustiveThreadActivity(prisma, fixture.input)))
  await prisma.messageThreadFollow.delete({ where: { rootMessageId_userId: {
    rootMessageId: row.rootMessageId, userId: fixture.input.userId,
  } } })
  assert.deepEqual(comparable(await listThreadActivity(prisma, fixture.input)),
    comparable(await exhaustiveThreadActivity(prisma, fixture.input)))
  assert.equal((await listThreadActivity(prisma, { ...fixture.input, teamId: fixture.teams[1]!.id }))
    .data.items.every((item) => fixture.channels.slice(2).some((channel) => channel.id === item.channelId)), true)
})

databaseTest('badge projections are body-free, constant-sized and fail closed for a bound identity', async (t) => {
  const prisma = new PrismaClient()
  const fixture = await seedThreadActivityPerformance(prisma, { roots: 2, replies: 8, restricted: false })
  t.after(async () => { await fixture.cleanup(); await prisma.$disconnect() })
  const summaries = async () => ({
    threads: await summarizeThreadActivity(prisma, fixture.input),
    direct: await summarizeUnreadDirectMessages(prisma, fixture.input),
  })
  const before = await summaries()
  assert.equal(before.threads.unreadTotal, 2)
  assert.equal(before.direct.unreadTotal, 1)
  assert.deepEqual(Object.keys(before.threads), ['unreadTotal'])
  assert.deepEqual(Object.keys(before.direct), ['unreadTotal'])
  await prisma.message.updateMany({ where: { threadId: { in: fixture.threads.map((thread) => thread.id) } },
    data: { content: 'PRIVATE-BODY'.repeat(1_000) } })
  const after = await summaries()
  assert.deepEqual(after, before)
  assert.equal(Buffer.byteLength(JSON.stringify(after)), Buffer.byteLength(JSON.stringify(before)))
  await prisma.organization.update({ where: { id: fixture.input.organizationId }, data: { externalOrgId: 'perf03-uoa' } })
  assert.deepEqual(await summaries(), { threads: { unreadTotal: 0 }, direct: { unreadTotal: 0 } })
})

databaseTest('rich inbox roots cannot expose system kickoffs refused by the single-message read', async (t) => {
  const prisma = new PrismaClient()
  const fixture = await seedThreadActivityPerformance(prisma, { roots: 2, replies: 8, restricted: false })
  t.after(async () => { await fixture.cleanup(); await prisma.$disconnect() })
  await prisma.message.update({ where: { id: fixture.rootIds[0]! }, data: {
    role: 'system', content: 'HIDDEN-SYSTEM-KICKOFF',
  } })
  const activity = await listThreadActivity(prisma, fixture.input)
  assert.equal(activity.data.items.length, 1)
  assert.equal(JSON.stringify(activity).includes('HIDDEN-SYSTEM-KICKOFF'), false)
  assert.deepEqual(await summarizeThreadActivity(prisma, fixture.input), { unreadTotal: 1 })
})
