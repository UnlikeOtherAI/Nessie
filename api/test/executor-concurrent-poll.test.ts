import assert from 'node:assert/strict'
import test from 'node:test'

import { closeExecutorRunSessions, readExecutorCommandResult } from '@nessie/executor-manage'
import { ExecutorCommandCancellationTargetSchema, ExecutorDaemonConcurrentCommandPollResponseSchema } from '@nessie/schemas'
import Fastify from 'fastify'

import { signExecutorDaemonPayload } from '../../executor/src/daemon-signature.js'
import {
  ATTACHMENT_SECRET, attachmentTestPrisma, seedAttachmentWorld, type AttachmentWorld,
} from '../../packages/executor-manage/test/command-attachment-fixture.js'
import { registerExecutorDaemonRoutes } from '../src/routes/executor-daemon-routes.js'

/**
 * The concurrent command poll (docs/sessions-and-concurrency.md) against the
 * real route and database: the whole payload is signed, capacity is filled and
 * never exceeded, envelopes carry their session and agent, the owner's Stop
 * closes a session, and an older daemon's answer keeps its shape.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip
const none = { file: 0, program: 0, coding: 0, browser: 0, mcp: 0 }

const withWorld = async (run: (world: AttachmentWorld, app: ReturnType<typeof Fastify>) => Promise<void>) => {
  const prisma = attachmentTestPrisma()
  const world = await seedAttachmentWorld(prisma)
  const app = Fastify()
  registerExecutorDaemonRoutes(app, { prisma, encryptionKeyRing: ATTACHMENT_SECRET } as never)
  try { await run(world, app) } finally {
    await app.close()
    try { await world.cleanup() } finally { await prisma.$disconnect() }
  }
}

const concurrentPoll = (world: AttachmentWorld, fields: Record<string, unknown>) => {
  const payload = {
    activeCommands: [], capacity: none, concurrency: 1, connectionEpoch: '1',
    executorId: world.executorId, observedAt: new Date().toISOString(), ...fields,
  }
  return { ...payload, signature: signExecutorDaemonPayload(world.machinePrivateKey, 'poll', payload) }
}

const targetOf = async (world: AttachmentWorld, commandId: string) => {
  const row = await world.prisma.executorCommand.findUniqueOrThrow({ where: { id: commandId } })
  return ExecutorCommandCancellationTargetSchema.parse({
    argumentDigest: row.argumentDigest, bindingFence: '1', bindingId: row.bindingId,
    capabilityRevision: 1, commandId, expiresAt: row.payloadExpiresAt!.toISOString(), idempotencyKey: row.toolCallId,
  })
}

const post = (app: ReturnType<typeof Fastify>, payload: unknown) =>
  app.inject({ method: 'POST', url: '/api/executor-daemon/commands/poll', payload })

dbTest('a concurrent poll fills its free capacity with session-carrying commands and never resends what it holds', async () => {
  await withWorld(async (world, app) => {
    const session = await world.prisma.executorRunSession.create({ data: { executorId: world.executorId, runId: world.runId } })
    const ids = []
    for (let index = 0; index < 3; index += 1) ids.push(await world.createCommand('leased', 'kelpie', 'mcp.call', session.id))
    const tampered = concurrentPoll(world, { capacity: { ...none, mcp: 2 } })
    tampered.capacity = { ...none, mcp: 3 }
    assert.equal((await post(app, tampered)).statusCode, 401, 'the signature covers every concurrent field')
    const first = await post(app, concurrentPoll(world, { capacity: { ...none, mcp: 2 } }))
    assert.equal(first.statusCode, 200)
    const answer = ExecutorDaemonConcurrentCommandPollResponseSchema.parse(first.json().data)
    assert.deepEqual(answer.commands.map((command) => command.commandId), ids.slice(0, 2), 'oldest first, up to capacity')
    for (const command of answer.commands) {
      assert.equal(command.sessionId, session.id)
      assert.equal(command.agentName, 'CTO')
    }
    assert.deepEqual(answer.cancellations, [])
    assert.deepEqual(answer.sessionClose, [])
    const held = await Promise.all(ids.slice(0, 2).map((id) => targetOf(world, id)))
    const second = ExecutorDaemonConcurrentCommandPollResponseSchema.parse((await post(app, concurrentPoll(world, {
      activeCommands: held, capacity: { ...none, mcp: 8 }, waiting: [{ commandId: ids[0], for: 'owner' }],
    }))).json().data)
    assert.deepEqual(second.commands.map((command) => command.commandId), [ids[2]])
    const waiting = await world.prisma.executorCommand.findMany({ where: { id: { in: ids.slice(0, 2) } }, orderBy: { createdAt: 'asc' } })
    assert.deepEqual(waiting.map((row) => row.daemonWaitingFor), ['owner', null], 'what the daemon says each held command waits for')
  })
})

dbTest('the owner\'s Stop closes the session, answers its close, and keeps its queued work off the computer', async () => {
  await withWorld(async (world, app) => {
    const stopped = await world.prisma.executorRunSession.create({ data: { executorId: world.executorId, runId: world.runId } })
    const queued = await world.createCommand('leased', 'kelpie', 'mcp.call', stopped.id)
    const answer = ExecutorDaemonConcurrentCommandPollResponseSchema.parse((await post(app, concurrentPoll(world, {
      capacity: { ...none, mcp: 8 }, stoppedSessions: [stopped.id],
    }))).json().data)
    assert.deepEqual(answer.sessionClose, [{ sessionId: stopped.id, reason: 'owner_stopped' }])
    assert.deepEqual(answer.commands, [])
    const row = await world.prisma.executorRunSession.findUniqueOrThrow({ where: { id: stopped.id } })
    assert.equal(row.closeReason, 'owner_stopped')
    assert.equal((await readExecutorCommandResult(world.prisma, ATTACHMENT_SECRET, queued))?.code, 'EXECUTOR_SESSION_STOPPED')
  })
})

dbTest('a session Nessie closed goes out with its reason, and an older daemon\'s answer keeps its shape', async () => {
  await withWorld(async (world, app) => {
    const session = await world.prisma.executorRunSession.create({ data: { executorId: world.executorId, runId: world.runId } })
    const command = await world.createCommand('leased', 'kelpie', 'mcp.call', session.id)
    const legacyPayload = { connectionEpoch: '1', executorId: world.executorId, observedAt: new Date().toISOString() }
    const legacy = await post(app, { ...legacyPayload, signature: signExecutorDaemonPayload(world.machinePrivateKey, 'poll', legacyPayload) })
    assert.equal(legacy.statusCode, 200)
    const delivered = legacy.json().data.command
    assert.equal(delivered.commandId, command)
    assert.equal('sessionId' in delivered, false, 'an older daemon parses envelopes strictly')
    assert.equal('agentName' in delivered, false)
    await closeExecutorRunSessions(world.prisma, { ids: [session.id] }, 'lease_ended')
    const answer = ExecutorDaemonConcurrentCommandPollResponseSchema.parse((await post(app, concurrentPoll(world, {}))).json().data)
    assert.deepEqual(answer.sessionClose, [{ sessionId: session.id, reason: 'lease_ended' }])
    assert.ok((await world.prisma.executorRunSession.findUniqueOrThrow({ where: { id: session.id } })).closeDeliveredAt)
  })
})
