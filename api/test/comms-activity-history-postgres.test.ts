import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { CommsActivityHistorySchema, MAX_PAGE_LIMIT, encodeKeysetCursor } from '@nessie/schemas'
import { ensureCommsEndpointRoom } from '../../packages/team-admin/src/comms-endpoint-room.js'
import { listCommsActivityHistory } from '../src/services/comms/activity-history.js'
import { loadCommsAccountActivity } from '../src/services/comms/account-activity.js'
import { createOverviewFixture, overviewActor } from './comms-overview-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('Clients history pages retained reviewable work without exposing kickoff prompts', async () => {
  const queries: string[] = []
  const prisma = new PrismaClient({ log: [{ level: 'query', emit: 'event' }] })
  prisma.$on('query', (event) => queries.push(event.query))
  const f = await createOverviewFixture(prisma)
  try {
    const actor = overviewActor(f.org.id, f.me.id)
    const room = await prisma.$transaction((tx) => ensureCommsEndpointRoom(tx, f.emailA))
    const ids = Array.from({ length: 7 }, () => randomUUID()).sort().reverse()
    const createdAt = new Date('2035-01-01T00:00:00Z')
    await prisma.thread.createMany({ data: ids.map((id) => ({
      id, channelId: room.id, title: 'Email customer', createdAt,
    })) })
    await prisma.message.createMany({ data: [
      { threadId: ids[0]!, role: 'system', content: 'PRIVATE KICKOFF', metadata: { clientsKickoff: {} } },
      { threadId: ids[1]!, role: 'assistant', content: 'Retained approval update', createdAt },
      ...ids.slice(2, 6).map((threadId) => ({
        threadId, role: 'assistant' as const, content: 'Reviewable work', createdAt,
      })),
      { threadId: ids[6]!, role: 'assistant', content: 'Removed update', deletedAt: createdAt },
    ] })
    await prisma.message.createMany({ data: Array.from({ length: 250 }, () => ({
      threadId: ids[1]!, role: 'assistant' as const, content: 'Retained update', createdAt,
    })) })
    queries.length = 0
    const first = await listCommsActivityHistory(prisma, actor, f.emailA.id, { limit: 2 })
    assert.ok(first)
    const aggregate = queries.find((query) => query.includes('GROUP BY') && query.includes('messages'))
    assert.ok(aggregate?.includes('MAX('), 'message timestamps must be aggregated inside PostgreSQL')
    assert.ok(aggregate.includes('thread_id') && aggregate.includes(' IN ('),
      'the aggregate must be restricted to the bounded page of thread ids')
    assert.equal(queries.some((query) => !query.includes('GROUP BY')
      && /^SELECT\s+(?:"[^"]+"\.)?"messages"\./.test(query)), false,
      'nested relation take must not materialize unbounded message rows before slicing')
    assert.deepEqual(first.data.threads.map((row) => row.id), ids.slice(1, 3), 'tied dates use stable id order')
    assert.equal(first.meta.total, 5, 'kickoff-only, deleted-only and empty bootstrap threads are not rows')
    assert.equal(first.data.threads[0]?.lastUpdateAt, createdAt.toISOString())
    assert.equal((await loadCommsAccountActivity(prisma, actor, f.emailA.id))?.threadId, ids[1],
      'a newer kickoff-only thread cannot mask the retained update')
    assert.equal((await loadCommsAccountActivity(prisma, actor, f.emailA.id, ids[0]))?.threadId, ids[0],
      'the valid empty thread still has its exact read-only link')
    assert.ok(!JSON.stringify(first).includes('PRIVATE KICKOFF'))
    assert.ok(first.meta.nextCursor)
    const second = await listCommsActivityHistory(prisma, actor, f.emailA.id,
      { limit: 2, cursor: first.meta.nextCursor })
    assert.ok(second)
    assert.deepEqual(second.data.threads.map((row) => row.id), ids.slice(3, 5))
    assert.ok(second.data.threads.every((row) => row.lastUpdateAt !== null))
    assert.ok(second.meta.prevCursor)
    const previous = await listCommsActivityHistory(prisma, actor, f.emailA.id,
      { limit: 2, cursor: second.meta.prevCursor, direction: 'backward' })
    assert.deepEqual(previous?.data.threads, first.data.threads)
    assert.ok(second.meta.nextCursor)
    const last = await listCommsActivityHistory(prisma, actor, f.emailA.id,
      { limit: 2, cursor: second.meta.nextCursor })
    assert.deepEqual(last?.data.threads.map((row) => row.id), ids.slice(5, 6))
    assert.equal(await prisma.thread.count({ where: { channelId: room.id } }), 8,
      'paging never removes historical work or the empty General thread')
    assert.equal(last?.meta.hasMore, false)
    const exact = await loadCommsAccountActivity(prisma, actor, f.emailA.id, ids[1])
    assert.equal(exact?.threadId, ids[1], 'older work opens by its own exact link')
    const other = await prisma.$transaction((tx) => ensureCommsEndpointRoom(tx, f.chatA))
    const foreignThread = await prisma.thread.findFirstOrThrow({ where: { channelId: other.id } })
    const foreignPage = await listCommsActivityHistory(prisma, actor, f.emailA.id,
      { limit: 2, cursor: encodeKeysetCursor(foreignThread) })
    assert.ok(foreignPage?.data.threads.every((row) => row.id !== foreignThread.id))
    assert.equal(await loadCommsAccountActivity(prisma, actor, f.emailA.id, foreignThread.id), null)
  } finally { await f.cleanup(); await prisma.$disconnect() }
})

databaseTest('Clients history requires the selected team, organisation and live membership', async () => {
  const prisma = new PrismaClient()
  const f = await createOverviewFixture(prisma)
  try {
    await prisma.$transaction((tx) => ensureCommsEndpointRoom(tx, f.emailA))
    await prisma.$transaction((tx) => ensureCommsEndpointRoom(tx, f.emailB))
    await prisma.teamMember.create({ data: { teamId: f.teamB.id, userId: f.me.id } })
    const actor = overviewActor(f.org.id, f.me.id)
    assert.ok(await listCommsActivityHistory(prisma, actor, f.emailA.id, { limit: 1 }))
    assert.equal(await listCommsActivityHistory(prisma, actor, f.emailB.id, { limit: 1 }), null,
      'membership in both teams never widens the selected team')
    assert.equal(await listCommsActivityHistory(prisma, overviewActor(f.org.id, f.gone.id), f.emailA.id, {}), null)
    assert.equal(await listCommsActivityHistory(prisma, overviewActor(f.org.id, f.outsider.id), f.emailA.id, {}), null)
    assert.equal(await listCommsActivityHistory(prisma, overviewActor(randomUUID(), f.me.id), f.emailA.id, {}), null)
    await prisma.channel.updateMany({
      where: { commsEndpointRoom: { id: f.emailA.id } }, data: { deletedAt: new Date() },
    })
    assert.equal(await listCommsActivityHistory(prisma, actor, f.emailA.id, {}), null)
  } finally { await f.cleanup(); await prisma.$disconnect() }
})


test('Activity history exposes bounded metadata without an internal prompt or message body', () => {
  const row = { id: randomUUID(), title: 'Customer work', createdAt: new Date().toISOString(), lastUpdateAt: null }
  assert.ok(CommsActivityHistorySchema.safeParse({ label: 'Support', threads: [row] }).success)
  assert.equal(CommsActivityHistorySchema.safeParse({
    label: 'Support', threads: [{ ...row, content: 'Internal prompt' }],
  }).success, false)
  assert.equal(CommsActivityHistorySchema.safeParse({
    label: 'Support', threads: Array.from({ length: MAX_PAGE_LIMIT + 1 }, () => row),
  }).success, false)
})
