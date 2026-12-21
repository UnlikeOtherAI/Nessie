import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { listExecutorHostSessions } from '../src/index.js'
import { leaseTestPrisma, seedLeaseWorld } from './lease-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('session paging reaches beyond 200 rows and reverses tied reported timestamps', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { codingSessions: true, pairingOwner: 'holder', scope: 'private' })
  const reportedAt = new Date('2026-10-02T10:00:00Z')
  const sessionIds = Array.from({ length: 203 }, () => randomUUID()).sort().reverse()
  try {
    await prisma.executorHostSession.createMany({ data: sessionIds.map((sessionId) => ({
      executorId: world.executorId, sessionId, ownerKey: 'sha256:' + 'a'.repeat(64), title: 'Paged session',
      agent: 'codex', root: 'work', status: 'working', reportedAt, requestedUntil: new Date(Date.now() + 60_000),
    })) })
    const first = await listExecutorHostSessions(prisma, world.holderContext, world.executorId, { limit: 100 })
    assert.equal(first.meta.total, 203)
    assert.deepEqual(first.data.map((row) => row.sessionId), sessionIds.slice(0, 100))
    const second = await listExecutorHostSessions(prisma, world.holderContext, world.executorId, {
      limit: 100, cursor: first.meta.nextCursor ?? undefined,
    })
    assert.deepEqual(second.data.map((row) => row.sessionId), sessionIds.slice(100, 200))
    const third = await listExecutorHostSessions(prisma, world.holderContext, world.executorId, {
      limit: 100, cursor: second.meta.nextCursor ?? undefined,
    })
    assert.deepEqual(third.data.map((row) => row.sessionId), sessionIds.slice(200))
    assert.equal(third.meta.hasMore, false)
    const previous = await listExecutorHostSessions(prisma, world.holderContext, world.executorId, {
      limit: 100, cursor: third.meta.prevCursor ?? undefined, direction: 'backward',
    })
    assert.deepEqual(previous.data, second.data)
    const allHosts = await listExecutorHostSessions(prisma, world.holderContext, undefined, { limit: 100 })
    assert.equal(allHosts.meta.total, 203)
    assert.deepEqual(allHosts.data, first.data)
    const walk = await listExecutorHostSessions(prisma, world.holderContext, undefined, {
      limit: 100, includeTotal: false,
    })
    assert.equal(walk.meta.total, undefined)
    assert.equal(walk.meta.nextCursor, allHosts.meta.nextCursor)
    assert.deepEqual(walk.data, allHosts.data)
    const ticket = { sessionIds: [sessionIds[0]!, sessionIds[202]!], includeTotal: false }
    const selected = await listExecutorHostSessions(prisma, world.holderContext, undefined, ticket)
    assert.deepEqual(selected.data.map(row => row.sessionId), ticket.sessionIds)
    assert.deepEqual((await listExecutorHostSessions(prisma, world.memberContext, undefined, ticket)).data, [])
    const otherReader = await listExecutorHostSessions(prisma, world.memberContext, world.executorId, { limit: 100 })
    assert.equal(otherReader.meta.total, 0)
    assert.deepEqual(otherReader.data, [])
  } finally { await world.cleanup(); await prisma.$disconnect() }
})
