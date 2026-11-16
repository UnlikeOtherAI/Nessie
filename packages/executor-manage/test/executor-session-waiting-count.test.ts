import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { countExecutorSessionsWaitingOnReader, listExecutorHostSessions } from '../src/index.js'
import { leaseTestPrisma, seedLeaseWorld } from './lease-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

// The Dev button's number (GET /api/executor-sessions/waiting-count): the
// sessions Dev's rows badge — the reader's own, unfinished, holding a request
// they can answer here — one per session, inside what the list answers.
dbTest('the Dev count is the reader’s own sessions waiting on an answer they can give', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { codingSessions: true, pairingOwner: 'holder', scope: 'private' })
  const session = (status: string, pending?: { answerable: boolean; count: number }) => ({
    executorId: world.executorId, sessionId: randomUUID(), ownerKey: 'sha256:' + 'a'.repeat(64),
    title: 'Session', agent: 'codex', root: 'work', status, reportedAt: new Date(),
    requestedUntil: new Date(Date.now() + 60_000),
    ...(pending ? { pendingKind: 'approval', pendingCount: pending.count,
      pendingAnswerable: pending.answerable, pendingSince: new Date() } : {}),
  })
  try {
    assert.equal(await countExecutorSessionsWaitingOnReader(prisma, world.holderContext), 0)
    await prisma.executorHostSession.createMany({ data: [
      session('working', { answerable: true, count: 3 }),
      session('waiting_for_input', { answerable: true, count: 1 }),
      session('unknown', { answerable: true, count: 1 }),
      session('working', { answerable: false, count: 1 }),
      session('failed', { answerable: true, count: 1 }),
      session('waiting_for_input'),
    ] })
    assert.equal((await listExecutorHostSessions(prisma, world.holderContext)).meta.total, 6)
    assert.equal(await countExecutorSessionsWaitingOnReader(prisma, world.holderContext), 3,
      'one per waiting session however many requests it holds; not one answered elsewhere, finished or idle')
    assert.equal(await countExecutorSessionsWaitingOnReader(prisma, world.memberContext), 0,
      'a reader who may not watch the computer counts none of it')
  } finally { await world.cleanup(); await prisma.$disconnect() }
})
