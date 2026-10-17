import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { resolveDisclosureViewer } from '@nessie/runtime'
import { buildAccessibleThreadWhere, loadUnreadReplyCounts } from '@nessie/team-admin'
import { randomUUID } from 'node:crypto'
import { encodeKeysetCursor } from '@nessie/schemas'

import { listThreadActivity, summarizeThreadActivity } from '../src/services/thread-activity.js'
import { summarizeUnreadDirectMessages } from '../src/services/unread-direct-message-summary.js'
import { exhaustiveThreadActivity } from './support/thread-activity-exhaustive-oracle.js'
import { seedThreadActivityPerformance } from './support/thread-activity-performance-fixture.js'
import { evaluateMessageReadAccess } from '../src/services/message-read-access.js'
import { assertRichActivity } from './support/thread-activity-rich-oracle.js'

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

const createExhaustiveFixture = async (t: TestContext) => {
  const started = performance.now()
  const phase = (name: string) => t.diagnostic(`oracle phase ${name}: ${Math.round(performance.now() - started)}ms`)
  const prisma = new PrismaClient()
  phase('seed started')
  const fixture = await seedThreadActivityPerformance(prisma)
  t.after(async () => {
    phase('cleanup started')
    try { await fixture.cleanup() } finally { await prisma.$disconnect() }
    phase('cleanup completed')
  })
  phase('seed completed')
  return { prisma, fixture, phase }
}

for (const [userIndex, role] of ['member', 'admin'].entries()) {
  databaseTest(`bounded Threads ${role} pages match an independent exhaustive disclosure oracle`,
    { timeout: 180_000 }, async (t) => {
      const { prisma, fixture, phase } = await createExhaustiveFixture(t)
      const userId = fixture.users[userIndex]!.id
      phase(`DM oracle started for ${userId === fixture.input.userId ? 'member' : 'admin'}`)
      assert.equal((await summarizeUnreadDirectMessages(prisma, { ...fixture.input, userId })).unreadTotal,
        await exhaustiveDirectMessageCount(prisma, { ...fixture.input, userId }))
      // Evaluate the frozen full-history oracle once for this immutable state.
      // Slice its already ordered result independently of the candidate SQL.
      phase('frozen activity oracle started')
      const reference = await exhaustiveThreadActivity(prisma, { ...fixture.input, userId, limit: 200 })
      phase('candidate pagination started')
      assert.equal(reference.meta.hasMore, false)
      for (const limit of [1, 25]) {
        const input = { ...fixture.input, userId, limit }
        let cursor: string | undefined
        const seen = new Set<string>()
        do {
          const items = reference.data.items.slice(seen.size, seen.size + limit)
          const hasMore = seen.size + items.length < reference.data.items.length
          const encode = (row: typeof items[number]) => encodeKeysetCursor({
            createdAt: new Date(row.latestReply.createdAt), id: row.latestReply.id,
          })
          const expected = { data: { items, unreadTotal: reference.data.unreadTotal }, meta: {
            hasMore, nextCursor: hasMore ? encode(items.at(-1)!) : null,
            prevCursor: cursor && items[0] ? encode(items[0]) : null,
          } }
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
        if (limit === 25) assert.equal(seen.size, reference.data.items.length)
      }
      phase('assertions completed')
    })
}

databaseTest('bounded Threads preserve read, mute, follow and team changes', { timeout: 180_000 }, async (t) => {
  const { prisma, fixture, phase } = await createExhaustiveFixture(t)
  phase('read, mute, follow and team changes started')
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
  const readReference = await exhaustiveThreadActivity(prisma, fixture.input)
  for (const unreadOnly of [false, true]) {
    const input = { ...fixture.input, unreadOnly }
    const expected = { ...readReference, data: { ...readReference.data,
      items: readReference.data.items.filter((item) => !unreadOnly || item.unread),
    } }
    assert.deepEqual(comparable(await listThreadActivity(prisma, input)), comparable(expected))
  }
  assert.equal((await summarizeUnreadDirectMessages(prisma, fixture.input)).unreadTotal,
    await exhaustiveDirectMessageCount(prisma, fixture.input))
  await prisma.channelMember.updateMany({ where: { userId: fixture.input.userId,
    channelId: { in: fixture.channels.map((channel) => channel.id) } }, data: { muted: true } })
  assert.deepEqual(comparable(await listThreadActivity(prisma, fixture.input)),
    comparable(readReference))
  await prisma.messageThreadFollow.delete({ where: { rootMessageId_userId: {
    rootMessageId: row.rootMessageId, userId: fixture.input.userId,
  } } })
  const remaining = readReference.data.items.filter((item) => item.rootMessageId !== row.rootMessageId)
  assert.deepEqual(comparable(await listThreadActivity(prisma, fixture.input)), comparable({ ...readReference,
    data: { items: remaining, unreadTotal: remaining.filter((item) => item.unread).length },
  }))
  assert.equal((await listThreadActivity(prisma, { ...fixture.input, teamId: fixture.teams[1]!.id }))
    .data.items.every((item) => fixture.channels.slice(2).some((channel) => channel.id === item.channelId)), true)
  phase('assertions completed')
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
  await prisma.channelMember.updateMany({ where: { channelId: fixture.channels[1]!.id }, data: { muted: true } })
  assert.equal((await summarizeUnreadDirectMessages(prisma, fixture.input)).unreadTotal, 1,
    'muting keeps the existing unread-room count semantics')
  const replies = await prisma.message.findMany({ where: { threadId: fixture.threads[1]!.id,
    rootMessageId: { not: null } }, select: { id: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  await prisma.messageBasisScope.createMany({ data: replies.map((message) => ({
    messageId: message.id, organizationId: fixture.input.organizationId,
    scopeType: 'user', scopeId: fixture.users[1]!.id,
  })) })
  await prisma.messageDisclosureSource.createMany({ data: replies.map((message) => ({
    messageId: message.id, organizationId: fixture.input.organizationId,
    sourceChannelId: fixture.channels[1]!.id, sourceAuthorUserId: fixture.users[1]!.id,
  })) })
  assert.equal((await summarizeUnreadDirectMessages(prisma, fixture.input)).unreadTotal, 0,
    'a room containing only withheld unread replies cannot contribute to a readable badge')
  const grant = await prisma.disclosureGrant.create({ data: { organizationId: fixture.input.organizationId,
    messageId: replies[0]!.id, grantedByUserId: fixture.users[1]!.id,
    audienceKind: 'user', audienceId: fixture.input.userId,
  } })
  assert.equal((await summarizeUnreadDirectMessages(prisma, fixture.input)).unreadTotal, 1,
    'a granted older unread reply survives hidden newest replies')
  await prisma.disclosureGrant.update({ where: { id: grant.id }, data: { revokedAt: new Date() } })
  assert.equal((await summarizeUnreadDirectMessages(prisma, fixture.input)).unreadTotal, 0)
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

databaseTest('rich metadata matches exhaustive readable history and the root read-marker sentinel', async (t) => {
  const prisma = new PrismaClient()
  const fixture = await seedThreadActivityPerformance(prisma, { roots: 8, replies: 24 })
  t.after(async () => { await fixture.cleanup(); await prisma.$disconnect() })
  await assertRichActivity(prisma, fixture.input, await listThreadActivity(prisma, fixture.input))
  const rootId = `ffffffff${randomUUID().slice(8)}`
  const replyId = `00000000${randomUUID().slice(8)}`
  const at = new Date('2026-10-10T00:00:00.000Z')
  await prisma.message.create({ data: { id: rootId, threadId: fixture.threads[0]!.id,
    userId: fixture.input.userId, role: 'user', content: 'Root at the reply timestamp', createdAt: at } })
  await prisma.message.create({ data: { id: replyId, rootMessageId: rootId, threadId: fixture.threads[0]!.id,
    userId: fixture.users[1]!.id, role: 'user', content: 'Unread tied reply', createdAt: at } })
  await prisma.messageThreadFollow.create({ data: { rootMessageId: rootId, userId: fixture.input.userId } })
  await prisma.messageConversationReadState.create({ data: { rootMessageId: rootId, userId: fixture.input.userId,
    lastReadAt: at, lastReadMessageId: rootId } })
  const activity = await listThreadActivity(prisma, fixture.input)
  await assertRichActivity(prisma, fixture.input, activity)
  const row = activity.data.items.find((item) => item.rootMessageId === rootId)!
  const oldCardCounts = await loadUnreadReplyCounts(prisma, [rootId], fixture.input.userId)
  assert.equal(oldCardCounts.get(rootId), 1, 'existing card projection treats the root id as a sentinel')
  assert.equal(row.root.unreadReplyCount, oldCardCounts.get(rootId))
  assert.equal(row.unread, true)
  const frozen = await exhaustiveThreadActivity(prisma, fixture.input)
  assert.equal(frozen.data.items.find((item) => item.rootMessageId === rootId)!.unread, false,
    'the frozen activity tuple bug is retained in the independent oracle, not copied into the new projection')
  assert.equal(activity.data.unreadTotal, frozen.data.unreadTotal + 1)
  assert.equal((await summarizeThreadActivity(prisma, fixture.input)).unreadTotal, activity.data.unreadTotal)
  const unreadOnly = await listThreadActivity(prisma, { ...fixture.input, unreadOnly: true })
  assert.ok(unreadOnly.data.items.some((item) => item.rootMessageId === rootId))
  await prisma.messageConversationReadState.delete({ where: { rootMessageId_userId: {
    rootMessageId: rootId, userId: fixture.input.userId,
  } } })
  await prisma.threadReadState.create({ data: { threadId: fixture.threads[0]!.id,
    userId: fixture.input.userId, lastReadAt: at } })
  const legacy = await listThreadActivity(prisma, fixture.input)
  await assertRichActivity(prisma, fixture.input, legacy)
  assert.equal(legacy.data.items.find((item) => item.rootMessageId === rootId)!.unread, false,
    'a legacy timestamp reads all messages at that timestamp; it has no per-message tie break')
  assert.equal((await loadUnreadReplyCounts(prisma, [rootId], fixture.input.userId)).get(rootId) ?? 0, 0)
})
