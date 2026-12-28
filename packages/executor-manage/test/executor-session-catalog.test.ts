import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { listExecutorSessionCatalog as readCatalog } from '../src/executor-session-catalog.js'
import { leaseTestPrisma, seedLeaseWorld } from './lease-fixture.js'

const listExecutorSessionCatalog = (...args: [Parameters<typeof readCatalog>[0],
  Parameters<typeof readCatalog>[1], Parameters<typeof readCatalog>[2]]) =>
  readCatalog(...args, 'https://nessie.example', { otherSessions: true })

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('native catalog pages before filtering, excludes T3 using either provider, and rechecks reader authority', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { codingSessions: true, pairingOwner: 'holder', scope: 'private' })
  const environmentId = randomUUID()
  const ids = Array.from({ length: 5 }, () => randomUUID())
  const query = { source: 'all' as const, executorId: world.executorId, limit: 1 }
  try {
    await prisma.executorHostSession.createMany({ data: ids.map((sessionId, index) => ({
      executorId: world.executorId, sessionId, ownerKey: 'sha256:' + 'a'.repeat(64),
      title: 'Same title', root: 'work', agent: index === 3 ? 'claude' : index === 4 ? 'terminal' : 'codex',
      status: 'unknown', reportedAt: new Date(1_790_000_000_000 + index * 1000),
      requestedUntil: new Date(Date.now() + 60_000), totalCostUsd: 42, turn: 9,
    })) })
    await prisma.executorT3Environment.create({ data: { executorId: world.executorId, environmentId } })
    await prisma.executorT3SessionSource.create({ data: {
      executorId: world.executorId, environmentId, threadId: 'original/thread', sessionId: ids[2]!,
      sourceKind: 't3_v2', sourceStorageKey: 'fixture', sourceSchemaVersion: 1, sourceState: 'archived',
    } })
    const first = await listExecutorSessionCatalog(prisma, world.holderContext, query)
    assert.deepEqual(first.sections.map(section => section.source), ['t3', 'codex', 'claude', 'terminal'])
    const codex = first.sections[1]!
    assert.equal(first.sections[0]?.availability, 'directory')
    assert.ok(codex.availability === 'reported' && codex.nextCursor)
    assert.deepEqual(codex.rows.map(row => row.sessionId), [ids[1]])
    assert.equal('totalCostUsd' in codex.rows[0]!, false)
    assert.equal('turn' in codex.rows[0]!, false)
    const continuation = { ...query, pageSource: 'codex' as const, cursor: codex.nextCursor }
    const second = await listExecutorSessionCatalog(prisma, world.holderContext, continuation)
    assert.ok(second.sections[0]?.availability === 'reported')
    assert.deepEqual(second.sections[0].rows.map(row => row.sessionId), [ids[0]])
    assert.equal(second.sections[0].nextCursor, null)
    await assert.rejects(listExecutorSessionCatalog(prisma, world.memberContext, continuation), /another catalog/)
    await assert.rejects(listExecutorSessionCatalog(prisma, world.holderContext,
      { ...continuation, pageSource: 'claude' }), /another catalog/)
    await assert.rejects(listExecutorSessionCatalog(prisma, world.holderContext,
      { ...continuation, cursor: 'not-a-cursor' }), /another catalog/)
    const denied = await listExecutorSessionCatalog(prisma, world.memberContext, query)
    assert.ok(denied.sections.every(section => section.availability === 'reported' ? section.rows.length === 0
      : section.availability === 'directory' ? section.environments.length === 0 : true))
    // Ambient project is intentionally irrelevant to selected-team session access.
    const otherProject = { ...world.holderContext, tenant: { ...world.holderContext.tenant, projectId: randomUUID() } }
    assert.deepEqual(await listExecutorSessionCatalog(prisma, otherProject, query), first)
    // With the other session types off, only T3 Code is listed, whatever a caller asks for.
    const onlyT3 = (input: typeof query & { pageSource?: 'codex'; cursor?: string }) =>
      readCatalog(prisma, world.holderContext, input, 'https://nessie.example', { otherSessions: false })
    assert.deepEqual((await onlyT3(query)).sections, [first.sections[0]])
    assert.deepEqual((await onlyT3(continuation)).sections, [])
    await prisma.executorHostSession.update({
      where: { executorId_sessionId: { executorId: world.executorId, sessionId: ids[0]! } },
      data: { reportedAt: new Date(1_790_000_100_000) },
    })
    await assert.rejects(listExecutorSessionCatalog(prisma, world.holderContext, continuation), /Refresh to continue/)
    const restart = await listExecutorSessionCatalog(prisma, world.holderContext, query)
    const updated = restart.sections[1]!
    assert.ok(updated.availability === 'reported')
    assert.equal(updated.rows[0]?.sessionId, ids[0])
  } finally { await world.cleanup(); await prisma.$disconnect() }
})
