import { generateKeyPairSync, sign } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { canonicalExecutorPayload } from '@nessie/schemas'
import {
  executorTakesWork, ExecutorError, reportExecutorHeartbeat, resolveExecutorAvailabilityCandidates,
} from '../src/index.js'
import { LOCAL_APPS, leaseTestPrisma, seedLeaseWorld } from './lease-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('the owner\'s pause on the computer is stored from its heartbeat and routes nothing to it', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { pairingOwner: 'holder', scope: 'private' })
  const keys = generateKeyPairSync('ed25519')
  try {
    await prisma.executor.update({ where: { id: world.executorId }, data: {
      machinePublicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'),
      activeConnectionEpoch: 1,
    } })
    const signed = (payload: Record<string, unknown>) => sign(null, Buffer.from(
      canonicalExecutorPayload('nessie.executor.daemon.heartbeat.v1', payload)), keys.privateKey).toString('base64url')
    const heartbeat = async (at: Date, paused: boolean) => {
      const payload = { executorId: world.executorId, connectionEpoch: '1', observedAt: at.toISOString(),
        ...(paused ? { ownerPaused: true as const } : {}) }
      return reportExecutorHeartbeat(prisma, { ...payload, signature: signed(payload) }, at)
    }
    const ask = () => resolveExecutorAvailabilityCandidates(prisma, world.holderContext, {
      agentId: world.agentId, executorId: world.executorId, operationKeys: LOCAL_APPS as never,
    })
    const stored = () => prisma.executor.findUniqueOrThrow({ where: { id: world.executorId } })

    const first = new Date()
    await heartbeat(first, false)
    assert.equal((await stored()).ownerPausedAt, null)
    assert.equal((await ask()).candidates.length, 1, 'an unpaused computer is offered')

    await heartbeat(first, true)
    const paused = await stored()
    assert.equal(paused.ownerPausedAt?.toISOString(), first.toISOString())
    assert.equal(paused.status, 'online', 'the pause is not Nessie\'s Turned off and not offline')
    assert.equal(executorTakesWork({ ...paused, removedAt: null }, first), false)
    const refused = await ask()
    assert.equal(refused.candidates.length, 0)
    assert.deepEqual(refused.explanations.map((entry) => entry.reason), ['owner_paused'])

    // A later paused report keeps the moment it was first paused.
    await heartbeat(new Date(first.getTime() + 20_000), true)
    assert.equal((await stored()).ownerPausedAt?.toISOString(), first.toISOString())

    // The field joins the signed payload: adding it to a signature made without it is refused.
    const unsigned = { executorId: world.executorId, connectionEpoch: '1', observedAt: new Date().toISOString() }
    await assert.rejects(
      reportExecutorHeartbeat(prisma, { ...unsigned, ownerPaused: true, signature: signed(unsigned) }),
      (error) => error instanceof ExecutorError && error.code === 'EXECUTOR_DAEMON_PROOF_INVALID',
    )

    // The first report without it resumes the computer.
    await heartbeat(new Date(), false)
    assert.equal((await stored()).ownerPausedAt, null)
    assert.equal((await ask()).candidates.length, 1)
  } finally {
    await world.cleanup()
    await prisma.$disconnect()
  }
})
