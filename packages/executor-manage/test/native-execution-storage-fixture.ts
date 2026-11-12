import { randomBytes, randomUUID } from 'node:crypto'
import { captureHumanAuthorityReference } from '@nessie/runtime'
import { leaseTestPrisma } from './lease-fixture.js'
import { seedT3EnvironmentWorld } from './t3-environment-fixture.js'

const id = () => randomBytes(32).toString('hex')
/** Actual FK/immutability storage only. These synthetic issuer/graph rows can
 * neither enroll a native issuer nor seal operation or mutation authority. */
export async function nativeExecutionStorageFixture() {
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
    return { prisma, world, issuer, createdAt, createGraph }
  } catch (error) { await world.cleanup(); await prisma.$disconnect(); throw error }
}
