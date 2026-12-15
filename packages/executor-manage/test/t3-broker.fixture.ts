import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import type { TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { canonicalExecutorPayload } from '../src/executor-canonical-json.js'

/** Synthetic server-offered delivery metadata, not engine or human provenance. */
export async function t3BrokerFixture(t: TestContext) {
  const database = new URL(process.env.DATABASE_URL!)
  database.searchParams.set('connection_limit', '4')
  const prisma = new PrismaClient({
    datasources: { db: { url: database.toString() } },
    transactionOptions: { maxWait: 20_000, timeout: 30_000 },
  })
  const organization = await prisma.organization.create({ data: { name: `T3 broker ${randomUUID()}` } })
  const user = await prisma.user.create({ data: {} })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const key = generateKeyPairSync('ed25519')
  const now = new Date()
  const executor = await prisma.executor.create({ data: { organizationId: organization.id,
    pairingOwnerUserId: user.id, label: 'Synthetic T3 broker', scopeKind: 'private', status: 'online',
    lastSeenAt: now, activeConnectionEpoch: 1n,
    machinePublicKey: key.publicKey.export({ type: 'spki', format: 'der' }).toString('base64url') } })
  const environmentId = `environment:opaque/${randomUUID()}`
  await prisma.executorT3Environment.create({ data: { executorId: executor.id, environmentId } })
  const source = { executorId: executor.id, environmentId, physicalRootKey: `physical:${randomUUID()}` }
  await prisma.executorT3SourceRoot.create({ data: { ...source, availability: 'available', captureGeneration: 'generation:1' } })
  const hostSession = await prisma.executorHostSession.create({ data: { executorId: executor.id,
    sessionId: randomUUID(), ownerKey: `owner:${randomUUID()}`, title: 'Synthetic', agent: 'codex',
    root: 'fixture', status: 'idle', reportedAt: now, requestedUntil: now } })
  const threadId = 'thread:opaque/not-a-uuid'
  await prisma.executorT3SessionSource.create({ data: { ...source, threadId, sessionId: hostSession.sessionId,
    sourceKind: 't3_v2', sourceStorageKey: 'synthetic-storage', sourceSchemaVersion: 80,
    sourceState: 'archived', captureGeneration: 'generation:1', sourceHighWater: 10n,
    captureDigest: 'synthetic-digest', importState: 'history_ready' } })
  const signPayload = (domain: string, payload: Record<string, unknown>) => ({ ...payload,
    signature: sign(null, Buffer.from(canonicalExecutorPayload(`nessie.executor.daemon.${domain}.v1`, payload)),
      key.privateKey).toString('base64url') })
  const signed = (domain: string, operation: Record<string, unknown>) => signPayload(domain, {
    executorId: executor.id, connectionEpoch: '1', observedAt: now.toISOString(), ...operation,
  })
  const offer = async (state = 'offered', commandId = `command:${randomUUID()}`) => {
    await prisma.executorT3CommandReceipt.create({ data: { executorId: executor.id, environmentId, commandId,
      actorReference: { actor: { actorType: 'user', actorId: user.id } },
      fingerprint: `hmac-sha256:${'a'.repeat(64)}`, fingerprintKeyVersion: 'fixture' } })
    const delivery = await prisma.executorT3Delivery.create({ data: { executorId: executor.id, environmentId,
      commandId, correlationId: `attempt:${randomUUID()}`, connectionEpoch: 1n, runtimeGeneration: 'runtime:1',
      relayOrdinal: 1n, state, payloadCiphertext: 'synthetic-opaque-ciphertext',
      createdAt: now, expiresAt: new Date(now.getTime() + 30_000) } })
    const body = (evidence: Record<string, unknown>, overrides: Record<string, unknown> = {}) => signed('t3_receipt', {
      operation: 't3.receipt.reconcile', environmentId, commandId, correlationId: delivery.correlationId,
      runtimeGeneration: delivery.runtimeGeneration, relayOrdinal: '1', evidence, ...overrides,
    })
    const receipt = () => prisma.executorT3CommandReceipt.findUniqueOrThrow({ where: {
      executorId_environmentId_commandId: { executorId: executor.id, environmentId, commandId } } })
    return { body, delivery, receipt }
  }
  return { prisma, now, executorId: executor.id, environmentId, source, threadId, signed, signPayload, offer }
}
