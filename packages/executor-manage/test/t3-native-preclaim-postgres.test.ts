import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'
import { captureHumanAuthorityReference } from '@nessie/runtime'
import { leaseTestPrisma } from './lease-fixture.js'
import { seedT3EnvironmentWorld } from './t3-environment-fixture.js'

if (!process.env.DATABASE_URL) throw Error('T3_PRECLAIM_REQUIRES_MIGRATED_ISOLATED_DATABASE')
const id = () => randomBytes(32).toString('hex')

// Actual PostgreSQL constraints only. Synthetic storage cannot enroll an issuer,
// seal an operation, grant a preclaim or mutate the original pending SQLite row.
test('preclaim identity remains immutable across expiry, concurrent issuance and replacement evidence', async () => {
  const prisma = leaseTestPrisma(), world = await seedT3EnvironmentWorld(prisma)
  try {
    const actor = (await world.actorFor(world.holderId))!
    const createdAt = new Date(), expiresAt = new Date(createdAt.getTime() + 60000)
    const issuer = await prisma.executorT3ExecutionIssuer.create({ data: {
      id: id(), executorId: world.executorId, organizationId: world.organizationId,
      teamId: world.teamId, userId: world.holderId, humanAuthority: captureHumanAuthorityReference(actor),
      requestId: randomUUID(), keyId: id(), publicKey: 'synthetic-storage-only', descriptor: {}, challenge: {},
      challengeDigest: `sha256:${id()}`, executorRevision: 1, connectionEpoch: 1n, createdAt, expiresAt,
    } })
    const createGraph = async () => {
      const inspection = await prisma.executorT3ExecutionInspection.create({ data: {
        id: id(), issuerId: issuer.id, executorId: world.executorId, environmentId: world.environmentId,
        correlationId: randomUUID(), requestSha256: `sha256:${id()}`, relayHmac: `hmac-sha256:${id()}`,
        fingerprintKeyVersion: 'synthetic-v1', requestCiphertext: 'synthetic-not-an-admission',
        authorityReference: {}, challenge: {}, createdAt, expiresAt,
      } })
      return prisma.executorT3ExecutionGraph.create({ data: {
        id: id(), issuerId: issuer.id, inspectionId: inspection.id, executorId: world.executorId,
        environmentId: world.environmentId, correlationId: inspection.correlationId,
        requestSha256: inspection.requestSha256, sourceRootKey: 'synthetic-root',
        sourceGeneration: 'synthetic-generation', receipt: {}, payload: {}, createdAt, expiresAt,
      } })
    }
    const graph = await createGraph(), anotherGraph = await createGraph()
    const observedAt = new Date(createdAt.getTime() - 10000)
    const record = (effectId = 'effect:雪:one', attemptCount = 2n) => ({ id: id(), graphId: graph.id,
      effectId, attemptCount, preparationReceipt: { storageFixture: true, observationNonce: id() },
      preparationReceiptDigest: `sha256:${id()}`, payload: 'synthetic-not-an-admission', observedAt,
      expiresAt: new Date(observedAt.getTime() + 5000) })
    const original = await prisma.executorT3ExecutionPreclaim.create({ data: record() })
    await assert.rejects(prisma.executorT3ExecutionPreclaim.create({ data: record() }),
      'expired logical graph/effect/attempt cannot be renewed with new evidence or nonce')
    await prisma.executorT3ExecutionPreclaim.create({ data: record(original.effectId, 3n) })
    await prisma.executorT3ExecutionPreclaim.create({ data: { ...record(), graphId: anotherGraph.id } })
    for (const data of [
      { id: id() }, { graphId: anotherGraph.id }, { effectId: 'replacement' }, { attemptCount: 8n },
      { preparationReceipt: { replacement: true } }, { preparationReceiptDigest: `sha256:${id()}` },
      { payload: 'replacement' }, { observedAt: new Date() }, { expiresAt: new Date() }, { createdAt: new Date(0) },
    ]) await assert.rejects(prisma.executorT3ExecutionPreclaim.update({ where: { id: original.id }, data }))
    await assert.rejects(prisma.executorT3ExecutionPreclaim.delete({ where: { id: original.id } }))
    const raced = await Promise.all([1, 2].map(() => prisma.executorT3ExecutionPreclaim.createMany({
      data: [record('concurrent', 9007199254740990n)], skipDuplicates: true,
    })))
    assert.equal(raced.reduce((total, result) => total + result.count, 0), 1)
    assert.equal(await prisma.executorT3ExecutionPreclaim.count({ where: {
      graphId: graph.id, effectId: 'concurrent', attemptCount: 9007199254740990n,
    } }), 1)
    for (const data of [
      { ...record('invalid'), graphId: id() }, { ...record('invalid'), attemptCount: -1n },
      { ...record('invalid'), attemptCount: 9007199254740991n },
      { ...record('invalid'), effectId: 'contains\ncontrol' }, { ...record('invalid'), id: 'invalid' },
      { ...record('invalid'), preparationReceiptDigest: 'invalid' },
      { ...record('invalid'), expiresAt: new Date(observedAt.getTime() + 5001) },
      { ...record('invalid'), expiresAt: observedAt },
    ]) await assert.rejects(prisma.executorT3ExecutionPreclaim.create({ data }))
    assert.equal((await prisma.executorT3ExecutionPreclaim.findUniqueOrThrow({ where: { id: original.id } }))
      .payload, original.payload)
    await prisma.executorT3ExecutionIssuer.delete({ where: { id: issuer.id } })
    assert.equal(await prisma.executorT3ExecutionPreclaim.count({ where: {
      graphId: { in: [graph.id, anotherGraph.id] },
    } }), 0)
  } finally { await world.cleanup(); await prisma.$disconnect() }
})
