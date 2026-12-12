import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { captureHumanAuthorityReference } from '@nessie/runtime'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { insertT3Credential, lockT3CredentialFamily, recordT3Proof } from '../src/t3-session/authorization/credential-store.js'
import { t3CredentialHash, verifyT3Dpop } from '../src/t3-session/authorization/proof.js'
import { leaseTestPrisma } from './lease-fixture.js'
import { seedT3EnvironmentWorld } from './t3-environment-fixture.js'

if (!process.env.DATABASE_URL) throw Error('T3_ENVIRONMENT_REQUIRES_MIGRATED_ISOLATED_DATABASE')

// Direct synthetic rows exercise storage invariants only, never source consent or positive production admission.
test('credential persistence keeps hashes and atomically serializes consumption, proof replay and revoke', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedT3EnvironmentWorld(prisma)
  try {
    const actor = (await world.actorFor(world.holderId))!
    const now = new Date()
    const family = await prisma.executorT3CredentialFamily.create({ data: {
      id: randomUUID(), executorId: world.executorId, environmentId: world.environmentId,
      organizationId: world.organizationId, teamId: world.teamId, userId: world.holderId,
      humanAuthority: captureHumanAuthorityReference(actor), sourceBinding: 'synthetic-storage-only',
      threadId: world.threadId, access: 'read', authorizationRevision: 1, connectionEpoch: 9007199254740993n,
      publicBaseUrl: `https://api.nessie.test/t3/environments/${world.routeKey}/`,
      createdAt: now, expiresAt: new Date(now.getTime() + 300_000),
    } })
    const bootstrap = await prisma.$transaction(tx => insertT3Credential(tx, family, 'bootstrap', now))
    const stored = await prisma.executorT3Credential.findUniqueOrThrow({ where: { id: bootstrap.credential.id } })
    assert.equal(stored.tokenHash, t3CredentialHash(bootstrap.token))
    assert.equal(JSON.stringify(stored).includes(bootstrap.token), false)
    const redeem = () => prisma.$transaction(async tx => {
      await lockT3CredentialFamily(tx, family.id, new Date())
      const consumed = await tx.executorT3Credential.updateMany({ where: { id: stored.id,
        consumedAt: null, revokedAt: null, expiresAt: { gt: new Date() } }, data: { consumedAt: new Date() } })
      if (consumed.count !== 1) throw Error('already-consumed')
      return insertT3Credential(tx, family, 'access', new Date(), stored.id)
    })
    const races = await Promise.allSettled([redeem(), redeem()])
    assert.equal(races.filter(result => result.status === 'fulfilled').length, 1)
    assert.equal(races.filter(result => result.status === 'rejected').length, 1)
    const access = await prisma.executorT3Credential.findFirstOrThrow({ where: { familyId: family.id, kind: 'access' } })
    const socket = await prisma.$transaction(tx => insertT3Credential(tx, family, 'socket', new Date(), access.id, 'rpc'))
    await assert.rejects(prisma.$transaction(tx => insertT3Credential(tx, family, 'socket', new Date(), access.id)))
    assert.ok(socket.credential.expiresAt <= access.expiresAt)
    const socketRaces = await Promise.all([1, 2].map(() => prisma.executorT3Credential.updateMany({
      where: { id: socket.credential.id, consumedAt: null }, data: { consumedAt: new Date() },
    })))
    assert.equal(socketRaces.reduce((sum, result) => sum + result.count, 0), 1)
    await assert.rejects(prisma.executorT3Credential.update({ where: { id: stored.id }, data: { consumedAt: null } }))
    await assert.rejects(prisma.executorT3CredentialFamily.update({ where: { id: family.id }, data: { access: 'execute' } }))
    const keys = await generateKeyPair('ES256')
    const signed = await new SignJWT({ jti: randomUUID(), htm: 'POST', htu: `${family.publicBaseUrl}oauth/token`,
      iat: Math.floor(Date.now() / 1000) }).setProtectedHeader({ typ: 'dpop+jwt', alg: 'ES256',
      jwk: await exportJWK(keys.publicKey) }).sign(keys.privateKey)
    const proof = await verifyT3Dpop({ proof: signed, method: 'POST', publicUrl: `${family.publicBaseUrl}oauth/token` })
    const proofRaces = await Promise.allSettled([1, 2].map(() => prisma.$transaction(tx =>
      recordT3Proof(tx, family.id, proof, new Date()))))
    assert.equal(proofRaces.filter(result => result.status === 'fulfilled').length, 1)
    assert.equal(proofRaces.filter(result => result.status === 'rejected').length, 1)
    await prisma.executorT3CredentialFamily.update({ where: { id: family.id }, data: { revokedAt: new Date() } })
    await assert.rejects(prisma.$transaction(tx => lockT3CredentialFamily(tx, family.id, new Date())),
      { code: 'T3_ENVIRONMENT_CREDENTIAL_REVOKED' })
    await assert.rejects(prisma.executorT3CredentialFamily.update({ where: { id: family.id },
      data: { revokedAt: null } }))
    await prisma.executorT3CredentialFamily.delete({ where: { id: family.id } })
    assert.equal(await prisma.executorT3Credential.count({ where: { familyId: family.id } }), 0)
    assert.equal(await prisma.ephemeralAuthToken.count({
      where: { kind: 'executor_t3_proof_replay', subjectId: family.id },
    }), 0)
  } finally { await world.cleanup(); await prisma.$disconnect() }
})
