import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import test from 'node:test'
import { type ExecutorSoftwareStatus, canonicalExecutorPayload } from '@nessie/schemas'
import { reportExecutorHeartbeat } from '../src/executor-daemon.js'
import { requestExecutorSoftwareUpdate } from '../src/executor-software.js'
import { executorSoftwareRecord } from '../src/executor-software-records.js'
import { leaseTestPrisma, seedLeaseWorld } from './lease-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const software: ExecutorSoftwareStatus = { format: 1, installedVersion: '1.0.0', sourceCommit: 'a'.repeat(40),
  availableVersion: '1.0.1', automatic: false, channel: 'stable', phase: 'available', canInstall: true }

test('a saved version remains visible while a new connection cannot inherit installation authority', () => {
  const observedAt = new Date()
  const row = { softwareStatus: software, softwareObservedAt: observedAt, softwareConnectionEpoch: 3n,
    activeConnectionEpoch: 4n,
    softwareUpdateRequest: { requestId: randomUUID(), requestedAt: observedAt.toISOString() } }
  assert.equal(executorSoftwareRecord(row).software?.installedVersion, '1.0.0')
  assert.equal(executorSoftwareRecord(row).software?.canInstall, false)
  assert.equal(executorSoftwareRecord(row).softwareUpdateRequested, true)
  assert.equal(executorSoftwareRecord({ ...row, activeConnectionEpoch: 3n }).software?.canInstall, true)
  assert.deepEqual(executorSoftwareRecord({ ...row, softwareStatus: null }), {})
})

dbTest('only the connected computer owner can queue an idempotent update in its selected team', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { scope: 'private' })
  const now = new Date()
  try {
    await prisma.executor.update({ where: { id: world.executorId }, data: {
      softwareStatus: software, softwareObservedAt: now, softwareConnectionEpoch: 3n,
      activeConnectionEpoch: 3n, status: 'online', lastSeenAt: now,
    } })
    const first = await requestExecutorSoftwareUpdate(prisma, world.adminContext, world.executorId, now)
    assert.deepEqual(await requestExecutorSoftwareUpdate(prisma, world.adminContext, world.executorId, now), first)
    await prisma.executorPrivateAssignment.updateMany({ where: { executorId: world.executorId, userId: world.holderId },
      data: { role: 'admin' } })
    await assert.rejects(requestExecutorSoftwareUpdate(prisma, world.holderContext, world.executorId, now),
      { code: 'SCOPE_ENTITLEMENT_DENIED' })
    await assert.rejects(requestExecutorSoftwareUpdate(prisma, { ...world.adminContext,
      tenant: { ...world.adminContext.tenant, teamId: randomUUID() } }, world.executorId, now),
    { code: 'EXECUTOR_NOT_FOUND' })
    await prisma.executor.update({ where: { id: world.executorId }, data: { activeConnectionEpoch: 4n } })
    await assert.rejects(requestExecutorSoftwareUpdate(prisma, world.adminContext, world.executorId, now),
      { code: 'EXECUTOR_SCOPE_INVALID' })
    await prisma.executor.update({ where: { id: world.executorId }, data: { activeConnectionEpoch: 3n,
      lastSeenAt: new Date(now.getTime() - 60_001) } })
    await assert.rejects(requestExecutorSoftwareUpdate(prisma, world.adminContext, world.executorId, now),
      { code: 'EXECUTOR_SCOPE_INVALID' })
  } finally { await world.cleanup(); await prisma.$disconnect() }
})

dbTest('signed reports acknowledge delivery only when current and preserve queued requests after replay or tampering', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { scope: 'private' })
  const keys = generateKeyPairSync('ed25519')
  const now = new Date()
  const heartbeat = (value: ExecutorSoftwareStatus, at: Date) => {
    const payload = { executorId: world.executorId, connectionEpoch: '3', observedAt: at.toISOString(), software: value }
    return { ...payload, signature: sign(null,
      Buffer.from(canonicalExecutorPayload('nessie.executor.daemon.heartbeat.v1', payload)), keys.privateKey)
      .toString('base64url') }
  }
  try {
    const publicKey = keys.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url')
    await prisma.executor.update({ where: { id: world.executorId }, data: {
      machinePublicKey: publicKey, activeConnectionEpoch: 3n, status: 'online', lastSeenAt: now,
    } })
    await reportExecutorHeartbeat(prisma, heartbeat(software, now), now)
    const request = await requestExecutorSoftwareUpdate(prisma, world.adminContext, world.executorId, now)
    const acknowledged = { ...software, requestId: request.requestId, phase: 'downloading' as const }
    const replay = await reportExecutorHeartbeat(prisma, heartbeat(acknowledged, new Date(now.getTime() - 1)), now)
    assert.equal(replay.softwareUpdateRequest?.requestId, request.requestId)
    const signed = heartbeat(acknowledged, new Date(now.getTime() + 1))
    await assert.rejects(reportExecutorHeartbeat(prisma, { ...signed,
      software: { ...acknowledged, installedVersion: '9.9.9' } }, now), { code: 'EXECUTOR_DAEMON_PROOF_INVALID' })
    const accepted = await reportExecutorHeartbeat(prisma, signed, now)
    assert.equal(accepted.softwareUpdateRequest, undefined)
    const row = await prisma.executor.findUniqueOrThrow({ where: { id: world.executorId } })
    assert.equal(executorSoftwareRecord(row).software?.phase, 'downloading')
    assert.equal(executorSoftwareRecord(row).softwareUpdateRequested, false)
    const next = await requestExecutorSoftwareUpdate(prisma, world.adminContext, world.executorId, now)
    assert.notEqual(next.requestId, request.requestId)
    const oldAck = await reportExecutorHeartbeat(prisma, heartbeat(acknowledged, new Date(now.getTime() + 2)), now)
    assert.equal(oldAck.softwareUpdateRequest?.requestId, next.requestId)
  } finally { await world.cleanup(); await prisma.$disconnect() }
})
