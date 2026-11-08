import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { leaseTestPrisma, seedLeaseWorld } from './lease-fixture.js'
import { sessionGrantWhere } from '../src/executor-session-access.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('native pairing-owner fallback excludes imported T3 identities even with legacy native sharing', async t => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { scope: 'private', pairingOwner: 'holder', codingSessions: true })
  t.after(async () => { await world.cleanup(); await prisma.$disconnect() })
  const nativeId = randomUUID(), importedId = randomUUID()
  const environmentId = `original:${randomUUID()}`
  await prisma.executorHostSession.createMany({ data: [nativeId, importedId].map(sessionId => ({
    executorId: world.executorId, sessionId, ownerKey: 'synthetic-native-owner', title: 'Synthetic',
    agent: 'codex', root: 'fixture', status: 'idle', reportedAt: new Date(), requestedUntil: new Date(),
  })) })
  await prisma.executorT3Environment.create({ data: { executorId: world.executorId, environmentId } })
  await prisma.executorT3SessionSource.create({ data: { executorId: world.executorId, environmentId,
    threadId: 'original:thread', sessionId: importedId, sourceKind: 't3_v2', sourceStorageKey: 'fixture',
    sourceSchemaVersion: 80 } })
  await prisma.executorHostSessionShare.create({ data: {
    executorId: world.executorId, sessionId: importedId, userId: world.holderId,
  } })
  const where = await sessionGrantWhere(prisma, { ...world.holderContext.tenant, userId: world.holderId })
  const rows = await prisma.executorHostSession.findMany({ where, select: { sessionId: true } })
  assert.deepEqual(rows.map(row => row.sessionId), [nativeId])
})
