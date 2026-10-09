import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { TERMINAL_SESSION_STOPPED_TOPIC } from '@nessie/schemas'
import { encryptExecutorCommandJson } from '../src/executor-command-codec.js'
import { executorCodingSessionOwnerKey } from '../src/executor-coding-session-owner.js'
import { enqueueTerminalSessionCallback, registerTerminalSessionCallback } from '../src/executor-terminal-callbacks.js'
import { createRun, leaseTestPrisma, postMessage, seedLeaseWorld } from './lease-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('terminal callbacks survive fast exit, repeated reports and receipt replay, and reject other owners', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { codingSessions: true, pairingOwner: 'holder', scope: 'private' })
  const secret = 'terminal-callback-test'
  try {
    const message = await postMessage(world, {})
    const run = await createRun(world, { triggerMessageId: message.id })
    const sessionId = randomUUID()
    const executorId = world.executorId
    const owner = { actorUserId: world.holderId, agentId: world.agentId }
    const ownerKey = executorCodingSessionOwnerKey(executorId, owner)
    const command = { binding: { executorId, runId: run.id },
      deliveryPayloadCiphertext: encryptExecutorCommandJson(secret, {
        args: { server: 'coding-sessions', tool: 'session_start', arguments: { agent: 'terminal' } },
        owner, runId: run.id,
      }) }
    const result = { success: true, content: [{ type: 'text', text: JSON.stringify({ sessionId, agent: 'terminal' }) }] }
    await prisma.executorHostSession.create({ data: { executorId, sessionId, ownerKey,
      title: 'CLI', agent: 'terminal', root: 'terminal', status: 'closed', exitCode: 7,
      reportedAt: new Date(), requestedUntil: new Date(0) } })
    const register = () => prisma.$transaction((tx) => registerTerminalSessionCallback(tx, secret, command, result))
    await register()
    await register()
    const watch = await prisma.executorTerminalWatch.findUniqueOrThrow({
      where: { executorId_sessionId: { executorId, sessionId } },
    })
    assert.equal(watch.originRunId, run.id)
    const countJobs = () => prisma.queueJob.count({
      where: { topic: TERMINAL_SESSION_STOPPED_TOPIC, idempotencyKey: watch.id },
    })
    assert.equal(await countJobs(), 1, 'exit before start receipt still queues one callback')
    await prisma.$transaction((tx) => enqueueTerminalSessionCallback(tx, executorId, sessionId))
    assert.equal(await countJobs(), 1)
    await prisma.queueJob.deleteMany({ where: { topic: TERMINAL_SESSION_STOPPED_TOPIC, idempotencyKey: watch.id } })
    await prisma.executorHostSession.update({ where: { executorId_sessionId: { executorId, sessionId } },
      data: { ownerKey: 'sha256:' + 'b'.repeat(64) } })
    await prisma.$transaction((tx) => enqueueTerminalSessionCallback(tx, executorId, sessionId))
    assert.equal(await countJobs(), 0, 'a different owner cannot trigger it')
    await prisma.executorHostSession.update({ where: { executorId_sessionId: { executorId, sessionId } },
      data: { ownerKey, status: 'working' } })
    await prisma.$transaction((tx) => enqueueTerminalSessionCallback(tx, executorId, sessionId))
    assert.equal(await countJobs(), 0, 'a quiet running program has not stopped')
    await prisma.executorTerminalWatch.update({ where: { id: watch.id }, data: { deliveredAt: new Date() } })
    await prisma.executorHostSession.update({ where: { executorId_sessionId: { executorId, sessionId } },
      data: { status: 'closed' } })
    await prisma.$transaction((tx) => enqueueTerminalSessionCallback(tx, executorId, sessionId))
    assert.equal(await countJobs(), 0, 'a delivered callback is never re-armed')
  } finally { await world.cleanup(); await prisma.$disconnect() }
})
