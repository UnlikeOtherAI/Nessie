import assert from 'node:assert/strict'
import test from 'node:test'

import { readExecutorCommandResult, requestExecutorCommandCancellation } from '@nessie/executor-manage'
import { EXECUTOR_COMMAND_CANCELLED_RESULT, ExecutorCommandCancellationTargetSchema } from '@nessie/schemas'
import Fastify from 'fastify'

import { ExecutorApiError } from '../../executor/src/api-client.js'
import { concurrentPollRefused } from '../../executor/src/daemon-command-poll.js'
import { signExecutorDaemonPayload } from '../../executor/src/daemon-signature.js'
import { executorCommandDigest } from '../../packages/executor-manage/src/executor-command-codec.js'
import {
  ATTACHMENT_SECRET, attachmentTestPrisma, seedAttachmentWorld, type AttachmentWorld,
} from '../../packages/executor-manage/test/command-attachment-fixture.js'
import { registerExecutorDaemonRoutes } from '../src/routes/executor-daemon-routes.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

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

const targetOf = async (world: AttachmentWorld, commandId: string) => {
  const row = await world.prisma.executorCommand.findUniqueOrThrow({ where: { id: commandId } })
  return ExecutorCommandCancellationTargetSchema.parse({
    argumentDigest: row.argumentDigest, bindingFence: '1', bindingId: row.bindingId,
    capabilityRevision: 1, commandId, expiresAt: row.payloadExpiresAt!.toISOString(), idempotencyKey: row.toolCallId,
  })
}

const signed = (world: AttachmentWorld,
  activeCommand?: ReturnType<typeof ExecutorCommandCancellationTargetSchema.parse>,
  overrides: { connectionEpoch?: string; domain?: 'poll' | 'cancel'; observedAt?: string } = {}) => {
  const payload = {
    ...(activeCommand ? { activeCommand } : {}), connectionEpoch: overrides.connectionEpoch ?? '1',
    executorId: world.executorId, observedAt: overrides.observedAt ?? new Date().toISOString(),
  }
  return { ...payload, signature: signExecutorDaemonPayload(
    world.machinePrivateKey, overrides.domain ?? (activeCommand ? 'cancel' : 'poll'), payload,
  ) }
}

dbTest('signed cancellation is durable across epochs and is acknowledged by an idempotent terminal receipt', async () => {
  await withWorld(async (world, app) => {
    const commandId = await world.createCommand('started')
    const target = await targetOf(world, commandId)
    const poll = (payload = signed(world, target)) => app.inject({
      method: 'POST', url: '/api/executor-daemon/commands/poll', payload,
    })
    assert.equal((await poll()).json().data.cancellation, null)
    await requestExecutorCommandCancellation(world.prisma, commandId)
    const response = await poll()
    assert.equal(response.statusCode, 200)
    const requestedAt = response.json().data.cancellation.requestedAt
    await requestExecutorCommandCancellation(world.prisma, commandId, new Date('2099-01-01T00:00:00.000Z'))
    assert.equal((await poll()).json().data.cancellation.requestedAt, requestedAt)
    assert.deepEqual(response.json().data.cancellation, {
      ...target, requestedAt: (await world.prisma.executorCommand.findUniqueOrThrow({ where: { id: commandId } }))
        .cancelRequestedAt!.toISOString(),
    })
    await world.prisma.executor.update({ where: { id: world.executorId }, data: { activeConnectionEpoch: 2n } })
    assert.equal((await poll()).statusCode, 409)
    assert.equal((await poll(signed(world, target, { connectionEpoch: '2' }))).statusCode, 200)
    const result = EXECUTOR_COMMAND_CANCELLED_RESULT
    const receiptPayload = {
      connectionEpoch: '2', executorId: world.executorId,
      receipt: {
        commandId, occurredAt: new Date().toISOString(), resultDigest: executorCommandDigest(result),
        state: 'result_acknowledged' as const,
      },
    }
    const send = () => app.inject({ method: 'POST', url: '/api/executor-daemon/commands/receipt', payload: {
      ...receiptPayload, result, signature: signExecutorDaemonPayload(world.machinePrivateKey, 'receipt', receiptPayload),
    } })
    assert.equal((await send()).statusCode, 200)
    assert.equal((await send()).statusCode, 200)
    assert.deepEqual(await readExecutorCommandResult(world.prisma, ATTACHMENT_SECRET, commandId), result)
    assert.equal((await poll(signed(world, target, { connectionEpoch: '2' }))).json().data.cancellation, null)
  })
})

dbTest('cancel proof rejects tampering, old domains and epochs; exact provenance never reaches another command', async () => {
  await withWorld(async (world, app) => {
    const commandId = await world.createCommand('started')
    const target = await targetOf(world, commandId)
    await requestExecutorCommandCancellation(world.prisma, commandId)
    const poll = (payload: unknown) => app.inject({ method: 'POST', url: '/api/executor-daemon/commands/poll', payload })
    assert.equal((await poll(signed(world, target, { domain: 'poll' }))).statusCode, 401)
    const tampered = signed(world, target)
    tampered.activeCommand = { ...target, bindingFence: '2' }
    assert.equal((await poll(tampered)).statusCode, 401)
    assert.equal((await poll(signed(world, target, { observedAt: '2000-01-01T00:00:00.000Z' }))).statusCode, 409)
    for (const replacement of [
      { bindingFence: '2' }, { argumentDigest: `sha256:${'a'.repeat(64)}` }, { capabilityRevision: 2 },
      { commandId: world.executorId }, { bindingId: world.executorId }, { idempotencyKey: 'other' },
      { bindingFence: '9'.repeat(100) }, { capabilityRevision: Number.MAX_SAFE_INTEGER },
      { expiresAt: '2099-01-01T00:00:00.000Z' },
    ]) {
      const response = await poll(signed(world, { ...target, ...replacement }))
      assert.equal(response.statusCode, 200)
      assert.deepEqual(response.json().data, { command: null, cancellation: null })
    }
    // Another paired executor cannot receive a cancellation for this one's command.
    const foreign = await seedAttachmentWorld(world.prisma)
    try {
      assert.deepEqual((await poll(signed(foreign, target))).json().data, { command: null, cancellation: null })
    } finally { await foreign.cleanup() }
  })
})

dbTest('legacy polls keep their response shape and an undelivered cancelled command never executes', async () => {
  await withWorld(async (world, app) => {
    const commandId = await world.createCommand('leased')
    await requestExecutorCommandCancellation(world.prisma, commandId)
    const response = await app.inject({
      method: 'POST', url: '/api/executor-daemon/commands/poll', payload: signed(world),
    })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json().data, { command: null })
    assert.deepEqual(await readExecutorCommandResult(world.prisma, ATTACHMENT_SECRET, commandId),
      EXECUTOR_COMMAND_CANCELLED_RESULT)
    const started = await world.createCommand('started')
    await requestExecutorCommandCancellation(world.prisma, started)
    const legacy = await app.inject({ method: 'POST', url: '/api/executor-daemon/commands/poll', payload: signed(world) })
    assert.deepEqual(legacy.json().data, { command: null })
    assert.equal((await world.prisma.executorCommand.findUniqueOrThrow({ where: { id: started } })).state, 'started')
  })
})

dbTest('a concurrent poll is refused by name, so the daemon falls back to one command at a time', async () => {
  await withWorld(async (world, app) => {
    const commandId = await world.createCommand('leased')
    const free = { browser: 1, coding: 1, file: 1, mcp: 1, program: 1 }
    const payload = {
      activeCommands: [], capacity: free, concurrency: 1, connectionEpoch: '1',
      executorId: world.executorId, observedAt: new Date().toISOString(),
    }
    const concurrent = await app.inject({ method: 'POST', url: '/api/executor-daemon/commands/poll', payload: {
      ...payload, signature: signExecutorDaemonPayload(world.machinePrivateKey, 'poll', payload),
    } })
    assert.equal(concurrent.statusCode, 400)
    const { error } = concurrent.json()
    assert.equal(error.code, 'VALIDATION_ERROR')
    // The daemon's own reading of the answer: this Nessie does not know the shape.
    assert.equal(concurrentPollRefused(new ExecutorApiError(error.message,
      { code: error.code, details: error.details, status: concurrent.statusCode })), true)
    assert.equal((await world.prisma.executorCommand.findUniqueOrThrow({ where: { id: commandId } })).state, 'leased')
    const single = await app.inject({ method: 'POST', url: '/api/executor-daemon/commands/poll', payload: signed(world) })
    assert.equal(single.statusCode, 200)
    assert.equal('command' in single.json().data && !('commands' in single.json().data), true)
  })
})

for (const kind of ['stop', 'pause'] as const) {
  dbTest(`a signed poll recovers a ${kind} whose worker did not persist its command cancellation`, async () => {
    await withWorld(async (world, app) => {
      const commandId = await world.createCommand('started')
      const target = await targetOf(world, commandId)
      const requestedAt = new Date()
      await world.prisma.run.update({ where: { id: world.runId }, data: kind === 'stop'
        ? { cancelRequestedAt: requestedAt } : { pauseRequestedAt: requestedAt } })
      assert.equal((await world.prisma.executorCommand.findUniqueOrThrow({ where: { id: commandId } }))
        .cancelRequestedAt, null)
      const poll = () => app.inject({
        method: 'POST', url: '/api/executor-daemon/commands/poll', payload: signed(world, target),
      })
      assert.equal((await poll()).json().data.cancellation.requestedAt, requestedAt.toISOString())
      const recorded = await world.prisma.executorCommand.findUniqueOrThrow({ where: { id: commandId } })
      assert.equal(recorded.cancelRequestedAt!.toISOString(), requestedAt.toISOString())
      // Continue can clear the run flag; the recovered command request remains durable.
      await world.prisma.run.update({ where: { id: world.runId }, data: {
        cancelRequestedAt: null, pauseRequestedAt: null,
      } })
      assert.equal((await poll()).json().data.cancellation.requestedAt, requestedAt.toISOString())
    })
  })
}
