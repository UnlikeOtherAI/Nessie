import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { ensureExecutorLogicalTools, recordExecutorCommandReceipt } from '@nessie/executor-manage'
import { EXECUTOR_COMMAND_CANCELLED_RESULT } from '@nessie/schemas'
import { executorCommandDigest } from '../../packages/executor-manage/src/executor-command-codec.js'
import { attachmentTestPrisma, seedAttachmentWorld, ATTACHMENT_SECRET } from '../../packages/executor-manage/test/command-attachment-fixture.js'
import { createExecutorCommandDispatch, type ExecutorCommandTarget } from '../src/run/executor-command-dispatch.js'
import { RunInterruption, watchRunControl } from '../src/run/execute/run-control.js'
import { guardToolCall } from '../src/run/tool-call-guard.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const worldForDispatch = async () => {
  const prisma = attachmentTestPrisma()
  const world = await seedAttachmentWorld(prisma)
  await prisma.teamMember.create({ data: { teamId: world.teamId, userId: world.holderId } })
  await prisma.executorBinding.update({ where: { id: world.bindingId }, data: { operationKey: 'sandbox.stop' } })
  await prisma.executorCapabilityRevision.updateMany({ where: { executorId: world.executorId }, data: { descriptor: {
    limits: { maxCommandRuntimeSeconds: 30, maxResultBytes: 65_536, maxSessions: 1 },
    localPolicyDigest: `sha256:${'a'.repeat(64)}`, operationKeys: ['sandbox.stop'],
    platform: { architecture: 'x64', os: 'windows', osMajorVersion: 26100 },
    sandboxBackend: 'none', supervisor: 'desktop', profiles: ['workspace_sandbox'], protocolVersion: 1, revision: 1,
  } } })
  await prisma.executorPrivateAssignment.createMany({ data: [
    { executorId: world.executorId, principalKind: 'user', role: 'admin', userId: world.holderId },
    { executorId: world.executorId, principalKind: 'agent', role: 'use', agentId: world.agentId },
  ] })
  await prisma.executorAgentOperationGrant.create({ data: {
    executorId: world.executorId, agentId: world.agentId, operationKey: 'sandbox.stop', state: 'allowed',
    authorizationRevision: 1, updatedByUserId: world.holderId,
  } })
  const logicalTools = await ensureExecutorLogicalTools(prisma, world.organizationId)
  await prisma.agent.update({ where: { id: world.agentId }, data: { toolPolicy: {
    [logicalTools.get('sandbox.stop')!]: true,
  } } })
  const message = await prisma.message.create({ data: {
    threadId: world.threadId, userId: world.holderId, role: 'user', content: 'Stop this sandbox',
  } })
  await prisma.run.update({ where: { id: world.runId }, data: { triggerMessageId: message.id } })
  const target: ExecutorCommandTarget = {
    bindingId: world.bindingId, codingSessionsServer: null, operationKey: 'sandbox.stop', sessionId: null, sessionProfile: null,
  }
  const makeDispatch = (client = prisma) => createExecutorCommandDispatch({
    authorization: { mode: 'request', organizationId: world.organizationId, userId: world.holderId },
    agentId: world.agentId, encryptionSecret: ATTACHMENT_SECRET, prisma: client,
    recordHostOutput: () => undefined, recordIdByProviderCall: new Map(), runId: world.runId,
  })
  return { ...world, makeDispatch, target, close: async () => {
    await prisma.run.update({ where: { id: world.runId }, data: { triggerMessageId: null } })
    await prisma.message.delete({ where: { id: message.id } })
    try { await world.cleanup() } finally { await prisma.$disconnect() }
  } }
}

const until = async <T>(read: () => Promise<T | null>): Promise<T> => {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    const value = await read()
    if (value) return value
    await delay(10)
  }
  throw new Error('The command did not reach the expected boundary.')
}

for (const kind of ['stop', 'pause'] as const) {
  dbTest(`${kind} releases the tool guard before machine acknowledgement and records the exact command cancellation`, async () => {
    const world = await worldForDispatch()
    const control = watchRunControl(world.prisma, world.runId)
    try {
      const work = guardToolCall({ runSignal: control.signal, subject: 'executor',
        timeoutError: () => new Error('timeout') },
        signal => world.makeDispatch()(world.target, 'executor_sandbox_stop', {}, kind, { signal }))
      const rejected = assert.rejects(work, (error) => error instanceof RunInterruption && error.kind === kind)
      const command = await until(() => world.prisma.executorCommand.findFirst({
        where: { bindingId: world.bindingId },
      }))
      await world.prisma.run.update({ where: { id: world.runId }, data: kind === 'stop'
        ? { cancelRequestedAt: new Date() } : { pauseRequestedAt: new Date() } })
      await rejected
      const cancelled = await until(() => world.prisma.executorCommand.findFirst({
        where: { id: command.id, cancelRequestedAt: { not: null } },
      }))
      assert.equal(cancelled.state, 'leased', 'Stop never invents an acknowledgement or unknown outcome')
      assert.equal(cancelled.toolCallId, command.toolCallId)
      assert.equal(cancelled.resultDigest, null)
      const record = await until(() => world.prisma.toolCall.findFirst({
        where: { id: command.toolCallId, endedAt: { not: null } },
      }))
      assert.equal(record.success, false)
      assert.match(record.outputPreview!, kind === 'stop' ? /Stopped by the person/ : /Paused by the person/)
    } finally { control.dispose(); await world.close() }
  })
}

dbTest('an abort during creation commit cancels the committed command; an already aborted call creates nothing', async () => {
  const world = await worldForDispatch()
  try {
    const control = new AbortController()
    const realTransaction = world.prisma.$transaction.bind(world.prisma)
    const client = new Proxy(world.prisma, { get: (prisma, property) => property === '$transaction'
      ? async (callback: Parameters<typeof realTransaction>[0]) => {
        const result = await realTransaction(callback as never)
        control.abort(new RunInterruption('stop'))
        return result
      } : Reflect.get(prisma, property) }) as PrismaClient
    await assert.rejects(world.makeDispatch(client)(world.target, 'executor_sandbox_stop', {}, 'commit', {
      signal: control.signal,
    }))
    const command = await until(() => world.prisma.executorCommand.findFirst({
      where: { bindingId: world.bindingId, cancelRequestedAt: { not: null } },
    }))
    assert.equal(command.state, 'leased')
    await assert.rejects(world.makeDispatch()(world.target, 'executor_sandbox_stop', {}, 'before', {
      signal: control.signal,
    }))
    assert.equal(await world.prisma.executorCommand.count({ where: { bindingId: world.bindingId } }), 1)
  } finally { await world.close() }
})

for (const kind of ['stop', 'pause'] as const) {
  dbTest(`an early cancelled receipt proves ${kind} from durable flags before the call signal aborts`, async () => {
    const world = await worldForDispatch()
    try {
      const control = new AbortController()
      const work = world.makeDispatch()(world.target, 'executor_sandbox_stop', {}, `early-${kind}`, {
        signal: control.signal,
      })
      const rejected = assert.rejects(work, error => error instanceof RunInterruption && error.kind === kind)
      const command = await until(() => world.prisma.executorCommand.findFirst({
        where: { bindingId: world.bindingId },
      }))
      await world.prisma.run.update({ where: { id: world.runId }, data: kind === 'stop'
        ? { cancelRequestedAt: new Date() } : { pauseRequestedAt: new Date() } })
      for (const state of ['accepted', 'started', 'result_acknowledged'] as const) {
        const result = state === 'result_acknowledged' ? EXECUTOR_COMMAND_CANCELLED_RESULT : undefined
        await recordExecutorCommandReceipt(world.prisma, ATTACHMENT_SECRET, world.executorId, {
          commandId: command.id, occurredAt: new Date().toISOString(), state,
          ...(result ? { resultDigest: executorCommandDigest(result) } : {}),
        }, result)
      }
      await rejected
      assert.equal(control.signal.aborted, false)
      const record = await world.prisma.toolCall.findUniqueOrThrow({ where: { id: command.toolCallId } })
      assert(record.endedAt)
      assert.equal(record.outputPreview, kind === 'stop'
        ? 'Stopped by the person before it finished.'
        : 'Paused by the person before it finished; it did not complete — call it again if it is still wanted.')
    } finally { await world.close() }
  })
}
