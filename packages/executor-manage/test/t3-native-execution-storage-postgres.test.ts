import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'
import { captureHumanAuthorityReference } from '@nessie/runtime'
import { leaseTestPrisma } from './lease-fixture.js'
import { seedT3EnvironmentWorld } from './t3-environment-fixture.js'

if (!process.env.DATABASE_URL) throw Error('T3_EXECUTION_REQUIRES_MIGRATED_ISOLATED_DATABASE')

// Synthetic storage rows test monotonicity, never successful enrollment or custody.
test('execution evidence cannot be substituted, renewed or unrevoked', async () => {
  const prisma = leaseTestPrisma(), world = await seedT3EnvironmentWorld(prisma)
  const id = () => randomBytes(32).toString('hex')
  try {
    const actor = (await world.actorFor(world.holderId))!
    const createdAt = new Date(), expiresAt = new Date(createdAt.getTime() + 60_000)
    const issuer = await prisma.executorT3ExecutionIssuer.create({ data: {
      id: id(), executorId: world.executorId, organizationId: world.organizationId,
      teamId: world.teamId, userId: world.holderId, humanAuthority: captureHumanAuthorityReference(actor),
      requestId: randomUUID(), keyId: id(), publicKey: 'synthetic-storage-only', descriptor: {}, challenge: {},
      challengeDigest: `sha256:${id()}`, executorRevision: 1, connectionEpoch: 1n, createdAt, expiresAt,
    } })
    await assert.rejects(prisma.executorT3ExecutionIssuer.update({ where: { id: issuer.id },
      data: { approvedAt: new Date() } }))
    await prisma.executorT3ExecutionIssuer.update({ where: { id: issuer.id }, data: {
      localProof: { storageFixture: true }, localProofDigest: `sha256:${id()}`, approvedAt: new Date(),
    } })
    for (const data of [{ publicKey: 'replacement' }, { expiresAt: new Date(expiresAt.getTime() + 1) },
      { localProof: { substituted: true } }]) {
      await assert.rejects(prisma.executorT3ExecutionIssuer.update({ where: { id: issuer.id }, data }))
    }
    const inspection = await prisma.executorT3ExecutionInspection.create({ data: {
      id: id(), issuerId: issuer.id, executorId: world.executorId, environmentId: world.environmentId,
      correlationId: randomUUID(), requestSha256: `sha256:${id()}`, relayHmac: `hmac-sha256:${id()}`,
      fingerprintKeyVersion: 'synthetic-v1', requestCiphertext: 'synthetic-not-an-admission',
      authorityReference: {}, challenge: {}, createdAt, expiresAt,
    } })
    await assert.rejects(prisma.executorT3ExecutionInspection.update({ where: { id: inspection.id },
      data: { fingerprintKeyVersion: 'synthetic-v2' } }))
    const graph = await prisma.executorT3ExecutionGraph.create({ data: {
      id: id(), issuerId: issuer.id, inspectionId: inspection.id, executorId: world.executorId,
      environmentId: world.environmentId, correlationId: inspection.correlationId,
      requestSha256: inspection.requestSha256, sourceRootKey: 'synthetic-root',
      sourceGeneration: 'synthetic-generation',
      receipt: {}, payload: {}, createdAt, expiresAt,
    } })
    const reservation = await prisma.executorT3ExecutionReservation.create({ data: {
      id: id(), graphId: graph.id, executorId: world.executorId, environmentId: world.environmentId,
      correlationId: inspection.correlationId, binding: {}, reservePayload: '{}', createdAt, expiresAt,
    } })
    await assert.rejects(prisma.executorT3ExecutionReservation.update({ where: { id: reservation.id },
      data: { launchPayload: '{}' } }))
    const raced = await Promise.allSettled([1, 2].map(value =>
      prisma.executorT3ExecutionReservation.updateMany({ where: { id: reservation.id },
        data: { reservationReceipt: { storageFixture: value } } })))
    assert.equal(raced.filter(result => result.status === 'fulfilled').length, 1)
    const frame = await prisma.executorT3ExecutionFrame.create({ data: { id: id(), reservationId: reservation.id,
      frameReceipt: { storageFixture: true }, frameReceiptDigest: `sha256:${id()}`,
      payload: 'synthetic-not-a-frame-admission', createdAt, expiresAt } })
    for (const data of [{ payload: 'replacement' }, { frameReceipt: { substituted: true } },
      { frameReceiptDigest: `sha256:${id()}` }, { expiresAt: new Date(expiresAt.getTime() + 1) },
      { reservationId: id() }]) {
      await assert.rejects(prisma.executorT3ExecutionFrame.update({ where: { id: frame.id }, data }))
    }
    await assert.rejects(prisma.executorT3ExecutionFrame.delete({ where: { id: frame.id } }))
    await assert.rejects(prisma.executorT3ExecutionFrame.create({ data: { id: id(), reservationId: id(),
      frameReceipt: {}, frameReceiptDigest: `sha256:${id()}`, payload: '{}', expiresAt } }))
    await prisma.executorT3ExecutionIssuer.update({ where: { id: issuer.id }, data: { revokedAt: new Date() } })
    await assert.rejects(prisma.executorT3ExecutionIssuer.update({ where: { id: issuer.id },
      data: { revokedAt: null } }))
    await prisma.executorT3ExecutionIssuer.delete({ where: { id: issuer.id } })
    assert.equal(await prisma.executorT3ExecutionReservation.count({ where: { id: reservation.id } }), 0)
    assert.equal(await prisma.executorT3ExecutionFrame.count({ where: { id: frame.id } }), 0)
  } finally { await world.cleanup(); await prisma.$disconnect() }
})
