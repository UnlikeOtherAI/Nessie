import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { TERMINAL_SESSION_STOPPED_TOPIC } from '@nessie/schemas'
import { dispatchTerminalSessionStopped } from '../../src/control/terminal-session-wake.js'
import { withChatMachines } from '../../../packages/executor-manage/test/chat-machine-fixture.js'
import { createRun, jobFor, postMessage } from '../../../packages/executor-manage/test/lease-fixture.js'
import { bindChatExecutors, bindChatContinuationExecutors } from '@nessie/executor-manage'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('a stopped CLI wakes its original chat once and rechecks only its original machine', async () => {
  await withChatMachines(async (world) => {
    const message = await postMessage(world, {})
    const origin = await createRun(world, { triggerMessageId: message.id })
    assert.equal(await bindChatExecutors(world.prisma, {
      runId: origin.id, job: jobFor(world, { messageId: message.id, runId: origin.id }),
    }), true)
    await world.prisma.run.update({ where: { id: origin.id }, data: { status: 'completed' } })
    const sessionId = randomUUID()
    const ownerKey = 'sha256:' + 'a'.repeat(64)
    const watch = await world.prisma.executorTerminalWatch.create({ data: {
      executorId: world.executorId, sessionId, ownerKey, originRunId: origin.id, actorUserId: world.holderId,
    } })
    await world.prisma.executorHostSession.create({ data: {
      executorId: world.executorId, sessionId, ownerKey, title: 'CLI', agent: 'terminal', root: 'terminal',
      status: 'closed', exitCode: 0, reportedAt: new Date(), requestedUntil: new Date(0),
    } })
    await Promise.all([
      dispatchTerminalSessionStopped(world.prisma, watch.id), dispatchTerminalSessionStopped(world.prisma, watch.id),
    ])
    const messages = await world.prisma.message.findMany({ where: { threadId: world.threadId, role: 'system',
      metadata: { path: ['terminalSessionStopped', 'watchId'], equals: watch.id } } })
    assert.equal(messages.length, 1)
    const run = await world.prisma.run.findFirstOrThrow({ where: { triggerMessageId: messages[0]!.id } })
    const job = await world.prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute', idempotencyKey: 'run:' + run.id } })
    const payload = job.payload as unknown as Parameters<typeof bindChatContinuationExecutors>[1]['job']
    assert.equal(payload.actorContext.actionContext.purpose, TERMINAL_SESSION_STOPPED_TOPIC)
    assert.equal(payload.actorContext.actor.actorType, 'agent')
    assert.equal(payload.actorContext.actionContext.effectiveUserId, undefined)
    assert.equal(await bindChatContinuationExecutors(world.prisma, { runId: run.id, job: payload }), true)
    const bindings = await world.prisma.executorBinding.findMany({ where: { runId: run.id } })
    assert.deepEqual(new Set(bindings.map((binding) => binding.executorId)), new Set([world.executorId]))
    await world.prisma.queueJob.deleteMany({ where: { id: job.id } })
  })
})
