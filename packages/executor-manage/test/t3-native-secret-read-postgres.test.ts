import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { nativeExecutionStorageFixture } from './native-execution-storage-fixture.js'

if (!process.env.DATABASE_URL) throw Error('T3_SECRET_READ_REQUIRES_MIGRATED_ISOLATED_DATABASE')
const id = () => randomBytes(32).toString('hex')

// Storage-only evidence cannot enroll an issuer, authorize a child or deliver a value.
test('secret slot identity survives expiry, replacement IDs and concurrent issuance', async () => {
  const { prisma, world, issuer, createdAt, createGraph } = await nativeExecutionStorageFixture()
  try {
    const graph = await createGraph(), anotherGraph = await createGraph()
    const observedAt = new Date(createdAt.getTime() - 10000)
    const record = (environmentIndex: number) => ({ id: id(), graphId: graph.id, environmentIndex,
      preparationReceipt: { storageFixture: true, planId: id(), slotId: id() },
      preparationReceiptDigest: `sha256:${id()}`, payload: 'synthetic-not-an-admission', observedAt,
      expiresAt: new Date(observedAt.getTime() + 5000) })
    const originalData = record(7)
    const original = await prisma.executorT3ExecutionSecretRead.create({ data: originalData })
    await assert.rejects(prisma.executorT3ExecutionSecretRead.create({ data: record(7) }),
      'new plan/read/sink identities must not free an expired logical slot')
    const duplicateReferenceSlot = await prisma.executorT3ExecutionSecretRead.create({ data: {
      ...record(8), preparationReceipt: originalData.preparationReceipt,
    } })
    assert.notEqual(duplicateReferenceSlot.id, original.id, 'another original index is an independent slot')
    const separateGraphSlot = await prisma.executorT3ExecutionSecretRead.create({ data: {
      ...record(7), graphId: anotherGraph.id,
    } })
    assert.notEqual(separateGraphSlot.graphId, original.graphId)
    for (const data of [
      { id: id() }, { graphId: anotherGraph.id }, { environmentIndex: 9 },
      { preparationReceipt: { replacedPlan: true } }, { preparationReceiptDigest: `sha256:${id()}` },
      { payload: 'replacement-nonce-or-evidence' }, { observedAt: new Date() },
      { expiresAt: new Date(original.expiresAt.getTime() + 1) }, { createdAt: new Date(0) },
    ]) await assert.rejects(prisma.executorT3ExecutionSecretRead.update({ where: { id: original.id }, data }))
    await assert.rejects(prisma.executorT3ExecutionSecretRead.delete({ where: { id: original.id } }))
    const raced = await Promise.all([1, 2].map(() => prisma.executorT3ExecutionSecretRead.createMany({
      data: [record(9)], skipDuplicates: true,
    })))
    assert.equal(raced.reduce((total, result) => total + result.count, 0), 1)
    assert.equal(await prisma.executorT3ExecutionSecretRead.count({ where: {
      graphId: graph.id, environmentIndex: 9,
    } }), 1)
    for (const data of [
      { ...record(10), graphId: id() }, { ...record(256) }, { ...record(-1) },
      { ...record(10), id: 'invalid' }, { ...record(10), preparationReceiptDigest: 'invalid' },
      { ...record(10), expiresAt: new Date(observedAt.getTime() + 5001) },
      { ...record(10), expiresAt: observedAt },
    ]) await assert.rejects(prisma.executorT3ExecutionSecretRead.create({ data }))
    assert.equal((await prisma.executorT3ExecutionSecretRead.findUniqueOrThrow({ where: { id: original.id } }))
      .payload, original.payload)
    await prisma.executorT3ExecutionIssuer.delete({ where: { id: issuer.id } })
    assert.equal(await prisma.executorT3ExecutionSecretRead.count({ where: {
      graphId: { in: [graph.id, anotherGraph.id] },
    } }), 0, 'only removal of the parent evidence graph retires its dependent storage')
  } finally { await world.cleanup(); await prisma.$disconnect() }
})
