import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import test from 'node:test'
import type { ExecutorSoftwareStatus } from '@nessie/schemas'

import { canonicalExecutorPayload, claimExecutorConnection, ExecutorError, getExecutorForUser,
  recordExecutorDaemonChallenge, reportExecutorHeartbeat, requestExecutorSoftwareUpdate } from '../src/index.js'
import { auditRows, leaseTestPrisma, seedLeaseWorld } from './lease-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const software: ExecutorSoftwareStatus = { format: 1, installedVersion: '1.0.0', sourceCommit: 'a'.repeat(40),
  automatic: false, channel: 'stable', phase: 'available', availableVersion: '1.0.1', canInstall: true }
const rejected = (error: unknown) => error instanceof ExecutorError

dbTest('signed software reports deliver one durable update request across reconnect and retain upgrade progress', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { scope: 'private' })
  const keys = generateKeyPairSync('ed25519')
  const now = new Date()
  const proof = (domain: string, payload: Record<string, unknown>) => sign(null,
    Buffer.from(canonicalExecutorPayload('nessie.executor.daemon.' + domain + '.v1', payload)), keys.privateKey)
    .toString('base64url')
  const heartbeat = (epoch: string, status: ExecutorSoftwareStatus | undefined, offset: number) => {
    const observedAt = new Date(now.getTime() + offset).toISOString()
    const payload = { executorId: world.executorId, connectionEpoch: epoch, observedAt,
      ...(status ? { software: status } : {}) }
    return reportExecutorHeartbeat(prisma, { ...payload, signature: proof('heartbeat', payload) }, new Date(observedAt))
  }
  try {
    await prisma.executor.update({ where: { id: world.executorId }, data: { activeConnectionEpoch: 7,
      machinePublicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url') } })
    await heartbeat('7', software, 0)
    const view = () => getExecutorForUser(prisma, world.adminContext, world.executorId)
    assert.deepEqual((await view())?.executor.software, software)
    for (const context of [world.holderContext, world.memberContext]) {
      await assert.rejects(requestExecutorSoftwareUpdate(prisma, context,
        { executorId: world.executorId, requestId: randomUUID() }), rejected)
    }
    const input = { executorId: world.executorId, requestId: randomUUID() }
    const request = await requestExecutorSoftwareUpdate(prisma, world.adminContext, input, now)
    assert.deepEqual(await requestExecutorSoftwareUpdate(prisma, world.adminContext,
      { ...input, requestId: randomUUID() }), request)
    assert.equal((await auditRows(world, 'executor.update_requested')).length, 1)
    assert.equal((await view())?.executor.softwareUpdateRequested, true)
    assert.deepEqual((await heartbeat('7', software, 1_000)).softwareUpdateRequest, request)

    const challenge = { executorId: world.executorId, challenge: randomUUID() }
    await recordExecutorDaemonChallenge(prisma, { ...challenge, expiresAt: new Date(Date.now() + 60_000) })
    const connection = await claimExecutorConnection(prisma, { ...challenge, signature: proof('claim', challenge) })
    assert.equal(connection.connectionEpoch, '8')
    assert.deepEqual((await heartbeat('8', software, 2_000)).softwareUpdateRequest, request)
    await assert.rejects(heartbeat('7', software, 3_000), rejected)

    const installing = { ...software, requestId: request.requestId, phase: 'installing' as const, targetVersion: '1.0.1' }
    assert.equal((await heartbeat('8', installing, 3_000)).softwareUpdateRequest, undefined)
    assert.equal((await view())?.executor.softwareUpdateRequested, false)
    await heartbeat('8', software, 1_000)
    assert.equal((await view())?.executor.software?.phase, 'installing')
    await heartbeat('8', undefined, 4_000)
    assert.equal((await view())?.executor.software?.phase, 'installing')

    const upgraded = { ...software, installedVersion: '1.0.1', sourceCommit: 'b'.repeat(40), phase: 'idle' as const,
      requestId: request.requestId }
    const original = { executorId: world.executorId, connectionEpoch: '8', observedAt: now.toISOString(), software }
    await assert.rejects(reportExecutorHeartbeat(prisma,
      { ...original, software: upgraded, signature: proof('heartbeat', original) }, now), rejected)
    await heartbeat('8', upgraded, 5_000)
    assert.equal((await view())?.executor.software?.installedVersion, '1.0.1')
    assert.equal((await view())?.executor.softwareObservedAt, new Date(now.getTime() + 5_000).toISOString())
    assert.deepEqual(await requestExecutorSoftwareUpdate(prisma, world.adminContext, input), request)
    assert.equal((await heartbeat('8', upgraded, 6_000)).softwareUpdateRequest, undefined)
  } finally { await world.cleanup(); await prisma.$disconnect() }
})

dbTest('computers without an installed updater cannot accept an update request', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { scope: 'private' })
  try {
    const input = { executorId: world.executorId, requestId: randomUUID() }
    await assert.rejects(requestExecutorSoftwareUpdate(prisma, world.adminContext, input), rejected)
    await prisma.executor.update({ where: { id: world.executorId }, data: {
      software: { ...software, canInstall: false, phase: 'unsupported' },
    } })
    await assert.rejects(requestExecutorSoftwareUpdate(prisma, world.adminContext, input),
      (error: unknown) => error instanceof ExecutorError && error.code === 'EXECUTOR_UPDATE_UNAVAILABLE')
    assert.equal((await auditRows(world, 'executor.update_requested')).length, 0)
  } finally { await world.cleanup(); await prisma.$disconnect() }
})
