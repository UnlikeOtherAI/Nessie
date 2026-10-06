import assert from 'node:assert/strict'
import test from 'node:test'
import { ExecutorError, renameExecutor } from '../src/index.js'
import { auditRows, leaseTestPrisma, seedLeaseWorld } from './lease-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('only someone who manages a computer renames it, and the rename is audited', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { scope: 'private' })
  try {
    const label = async () => (await prisma.executor.findUniqueOrThrow({ where: { id: world.executorId } })).label
    // The holder may use the machine but not manage it; the member cannot even see it.
    for (const context of [world.holderContext, world.memberContext]) {
      await assert.rejects(
        renameExecutor(prisma, context, { executorId: world.executorId, label: 'Taken over' }),
        (error: unknown) => error instanceof ExecutorError,
      )
    }
    assert.equal(await label(), 'Minis')
    assert.deepEqual(
      await renameExecutor(prisma, world.adminContext, { executorId: world.executorId, label: '  Studio Mac ' }),
      { label: 'Studio Mac' },
    )
    assert.equal(await label(), 'Studio Mac')
    const audits = await auditRows(world, 'executor.renamed')
    assert.equal(audits.length, 1)
    assert.equal(audits[0]?.resourceId, world.executorId)
    assert.deepEqual(audits[0]?.metadata, { from: 'Minis', to: 'Studio Mac' })
    await prisma.executor.update({ where: { id: world.executorId }, data: { removedAt: new Date() } })
    await assert.rejects(
      renameExecutor(prisma, world.adminContext, { executorId: world.executorId, label: 'Gone' }),
      (error: unknown) => error instanceof ExecutorError && error.code === 'EXECUTOR_NOT_FOUND',
    )
  } finally {
    await world.cleanup()
    await prisma.$disconnect()
  }
})
