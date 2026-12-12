import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { leaseTestPrisma, seedLeaseWorld } from './lease-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/** Actual migration fences; synthetic product rows are not native consent or
 * historical-ownership proof. No UOA identity or membership mirror is seeded.
 */
dbTest('issuer key replacement and subject change/restore cannot revive a product delegation', async () => {
  const db = leaseTestPrisma()
  const world = await seedLeaseWorld(db, { pairingOwner: 'holder', scope: 'private' })
  try {
    const environmentId = randomUUID(), root = randomUUID()
    await db.executorT3Environment.create({ data: { executorId: world.executorId, environmentId } })
    await db.executorT3SourceRoot.create({ data: { executorId: world.executorId, environmentId,
      physicalRootKey: root, availability: 'available', captureGeneration: 'fixture:first' } })
    const issuer = await db.executorT3ImportIssuer.create({ data: {
      id: randomUUID(), requestId: randomUUID(), executorId: world.executorId, organizationId: world.organizationId,
      teamId: world.holderContext.tenant.teamId!, userId: world.holderId, subject: 'fixture-original',
      externalOrgId: 'fixture-org', externalTeamId: 'fixture-team', environmentId, physicalRootKey: root,
      admittedRootKey: 'fixture-admission', databaseIdentity: 'fixture-database', environmentIdentity: 'fixture-environment',
      publicKey: 'fixture-public-only', keyId: 'a'.repeat(64), challenge: {}, challengeDigest: 'b'.repeat(64),
      executorRevision: 1, expiresAt: new Date(Date.now() + 60_000),
    } })
    await assert.rejects(db.executorT3ImportIssuer.update({ where: { id: issuer.id },
      data: { publicKey: 'different-key' } }), /retained issuer immutable/)
    const now = new Date()
    const grant = await db.executorT3ImportGrant.create({ data: {
      id: randomUUID(), requestId: randomUUID(), issuerEnrollmentId: issuer.id,
      executorId: world.executorId, organizationId: world.organizationId,
      teamId: world.holderContext.tenant.teamId!, userId: world.holderId, subject: 'fixture-original',
      externalOrgId: 'fixture-org', externalTeamId: 'fixture-team', environmentId, physicalRootKey: root,
      admittedRootKey: 'fixture-admission', databaseIdentity: 'fixture-database', environmentIdentity: 'fixture-environment',
      captureGeneration: 'fixture:first', generation: randomUUID(), executorRevision: 1, connectionEpoch: 1n,
      selection: { kind: 'whole_source' }, challenge: {}, challengeDigest: 'c'.repeat(64), humanAuthority: {},
      createdAt: now, expiresAt: new Date(now.getTime() + 30_000), challengeExpiresAt: new Date(now.getTime() + 30_000),
    } })
    const rootKey = { executorId_physicalRootKey: { executorId: world.executorId, physicalRootKey: root } }
    const operationBinding = { requestDigest: 'a'.repeat(64), relayRequestDigest: `hmac-sha256:${'b'.repeat(64)}`,
      correlationId: 'fixture:read', scope: { kind: 'thread', threadId: 'fixture:thread' } }
    const lease = await db.executorT3ImportReadLease.create({ data: { id: randomUUID(), grantId: grant.id,
      tokenDigest: randomUUID(), purpose: 'catalog', threadIds: ['fixture:thread'], projectIds: [],
      humanAuthority: {}, connectionEpoch: 1n, expiresAt: grant.expiresAt, operationBinding } })
    await assert.rejects(db.executorT3ImportReadLease.update({ where: { id: lease.id },
      data: { operationBinding: { ...operationBinding, correlationId: 'fixture:other' } } }), /retained import lease immutable/)
    await assert.rejects(db.executorT3ImportReadLease.update({ where: { id: lease.id },
      data: { expiresAt: new Date(grant.expiresAt.getTime() + 60_000) } }), /retained import lease immutable/)
    await db.executorT3SourceRoot.update({ where: rootKey, data: { captureGeneration: 'fixture:replacement' } })
    await db.executorT3SourceRoot.update({ where: rootKey, data: { captureGeneration: 'fixture:first' } })
    assert.ok((await db.executorT3ImportGrant.findUniqueOrThrow({ where: { id: grant.id } })).revokedAt,
      'even a pending grant cannot revive after generation change-and-restore')
    assert.ok((await db.executorT3ImportReadLease.findUniqueOrThrow({ where: { id: lease.id } })).revokedAt)
    await assert.rejects(db.executorT3ImportReadLease.update({ where: { id: lease.id },
      data: { localCheckedAt: new Date() } }), /retained import lease immutable/,
    'a native reply arriving after source revocation cannot revive the lease')
    await assert.rejects(db.executorT3ImportGrant.update({ where: { id: grant.id }, data: { revokedAt: null } }),
      /retained import grant immutable/)
    await db.user.update({ where: { id: world.holderId }, data: { uoaSub: 'fixture-replaced-' + randomUUID() } })
    await db.user.update({ where: { id: world.holderId }, data: { uoaSub: null } })
    const revoked = await db.executorT3ImportIssuer.findUniqueOrThrow({ where: { id: issuer.id } })
    assert.ok(revoked.revokedAt)
    await assert.rejects(db.executorT3ImportIssuer.update({ where: { id: issuer.id }, data: { revokedAt: null } }),
      /retained issuer immutable/)
  } finally { await world.cleanup(); await db.$disconnect() }
})
