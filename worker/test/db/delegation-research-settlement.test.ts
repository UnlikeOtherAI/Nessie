import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { type PrismaClient } from '@prisma/client'
import { PushDispatchJobPayloadSchema, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { createUoaHumanAdmission } from '@nessie/runtime'
import { handlePushDispatch } from '../../src/control/push-dispatch.js'
import { sweepAgentDelegations } from '../../src/run/delegation/reconcile.js'
import { completeRunExecution } from '../../src/run/execute/completion.js'
import { handleRunExecutionFailure } from '../../src/run/execute/failure.js'
import { buildCancelStopNotice, finalizeCancelledRun } from '../../src/run/execute/cancel-stop.js'
import { terminalizeUnstartedRun } from '../../src/run/execute/unstarted-run.js'
import { claimRunForExecution, loadRunContext, withRunExecutorFence } from '../../src/run/execute/lifecycle.js'
import type { ExecutionDependencies } from '../../src/run/execute/types.js'
import { createWorkerHumanAuthority } from '../../src/run/human-authority.js'
import { ENCRYPTION_KEY_RING, fcmCred, fcmSecret, makeFakePrisma, recordingSenders } from '../push-dispatch-test-support.js'
import { researchFixture } from './research-return-fixture.js'
import { runDatabaseTest } from './support.js'

const pending = async (t: TestContext) => {
  const fixture = await researchFixture()
  const { prisma, root, child, threadId, secret } = fixture
  t.after(fixture.cleanup)
  await sweepAgentDelegations(prisma)
  const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: `specialist-return:${root.id}` } })
  const payload = RunExecuteJobPayloadSchema.parse(job.payload)
  const runId = payload.runId
  const events: string[] = []
  const deps = { prisma, humanAuthorityAdmission: createUoaHumanAdmission(prisma), realtimeTransport: {
    publishWs: async (_: unknown, event: { event: string }) => { events.push(event.event) },
    publishSse: async () => {},
  } } as unknown as ExecutionDependencies
  const refresh = createWorkerHumanAuthority(deps, payload.actorContext)
  await refresh()
  const context = await loadRunContext(prisma, payload)
  assert(context?.conversationReturn)
  context.consumedSources = child.consumedSources!
  context.replyRootMessageId = context.conversationReturn.target.rootMessageId
  const replies = () => prisma.message.findMany({ where: { threadId, role: 'assistant' } })
  const pushes = () => prisma.queueJob.findMany({ where: { idempotencyKey: `push:reply:${root.id}` } })
  const complete = (db = prisma) => completeRunExecution({ ...deps, prisma: db }, payload, context,
    { planId: randomUUID(), rootStepId: randomUUID() },
    { invocations: [], iterations: 1, memories: [], responseText: secret, toolCallsUsed: 0 })
  const cancel = (db = prisma) => finalizeCancelledRun({ ...deps, prisma: db }, payload, context, null,
    { invocations: [], hadPartialText: true, responseText: secret, notice: buildCancelStopNotice(true) })
  return { ...fixture, context, complete, cancel, events, refresh, payload, deps, pushes, replies, runId }
}

// Throw from the terminal compare-and-set, after the real message and push
// writes. Separate connections cannot see either write if settlement rolls back.
for (const mode of ['failure', 'unstarted', 'cancellation', 'push']) {
  runDatabaseTest('a replacement can finish once after rollback of ' + mode, async t => {
    const { prisma, secret, root, runId, replies, pushes, complete, cancel, payload,
      context, events, deps } = await pending(t)
    const status = mode === 'push' ? 'completed' : mode === 'cancellation' ? 'cancelled' : 'failed'
    let injected = false
    const interrupt = (data: { status?: unknown }) => {
      if (data.status !== status) return
      injected = true
      throw new Error('simulated process exit at terminal write')
    }
    const broken = prisma.$extends({ query: { run: {
      async updateMany({ args, query }) { interrupt(args.data); return query(args) },
      async update({ args, query }) { interrupt(args.data); return query(args) },
    } } }) as unknown as PrismaClient
    const failing = { ...deps, prisma: broken }
    await withRunExecutorFence(runId, async () => {
      if (mode !== 'unstarted') assert((await claimRunForExecution(prisma, runId)).claimed)
      if (mode === 'push') await assert.rejects(complete(broken))
      if (mode === 'cancellation') await assert.rejects(cancel(broken))
      if (mode === 'failure') await assert.rejects(handleRunExecutionFailure(failing, payload, context,
        { error: new Error('synthetic inference failure'), planContext: null, streamStarted: false }))
      if (mode === 'unstarted') await assert.rejects(terminalizeUnstartedRun(failing, payload, context, 'fixture', {}))
    })
    assert(injected)
    assert.deepEqual(await replies(), [])
    assert.deepEqual(await pushes(), [])
    assert(!events.includes('message.reply'))
    await prisma.run.update({ where: { id: runId }, data: { executorHeartbeatAt: new Date(0) } })
    await withRunExecutorFence(runId, async () => {
      assert((await claimRunForExecution(prisma, runId)).claimed)
      await complete()
    })
    assert.deepEqual((await replies()).map(row => [row.id, row.content]), [[root.id, secret]])
    assert.equal((await pushes()).length, 1)
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: runId } })).executorToken, null)
  })
}

runDatabaseTest('a cancelled return with a revoked source emits one fixed notice and no partial text', async t => {
  const { prisma, calendar, userId, runId, cancel, events, replies, pushes, secret } = await pending(t)
  await withRunExecutorFence(runId, async () => {
    assert((await claimRunForExecution(prisma, runId)).claimed)
    await prisma.channelMember.deleteMany({ where: { channelId: calendar.id, userId } })
    await cancel()
  })
  const messages = await replies()
  assert.equal(messages.length, 1)
  assert.match(messages[0]!.content, /access changed/)
  assert(!JSON.stringify(messages).includes(secret))
  assert.deepEqual(await pushes(), [])
  assert.equal(events.filter(event => event === 'message.reply').length, 1)
})

runDatabaseTest('the final human receipt is refreshed before the return transaction', async t => {
  const { prisma, runId, context, complete, refresh, replies } = await pending(t)
  let refreshes = 0
  context.assertHumanAuthority = async () => { refreshes++; await refresh() }
  await withRunExecutorFence(runId, async () => {
    assert((await claimRunForExecution(prisma, runId)).claimed)
    await complete()
  })
  assert.equal(refreshes, 1)
  assert.equal((await replies()).length, 1)
})

runDatabaseTest('the actual queued private return stays generic and dispatch rechecks mute and membership', async t => {
  const { prisma, runId, channelId, userId, organizationId, complete, pushes, secret } = await pending(t)
  await withRunExecutorFence(runId, async () => {
    assert((await claimRunForExecution(prisma, runId)).claimed)
    await complete()
  })
  const payload = PushDispatchJobPayloadSchema.parse((await pushes())[0]!.payload)
  assert.equal(payload.contentVisibility, 'generic')
  assert.equal(payload.genericBody, 'An agent reply is ready.')
  assert(!JSON.stringify(payload).includes(secret))
  const fake = makeFakePrisma({ creds: [fcmCred()], secrets: [fcmSecret()], deleted: [], members: [], tokens: [] })
  const db = new Proxy(prisma, { get(target, key) {
    if (key === 'pushCredential' || key === 'mcpOAuthSecret') return fake[key]
    return Reflect.get(target, key, target)
  } })
  const { fcmPayloads, senders } = recordingSenders()
  const dispatch = () => handlePushDispatch({ prisma: db, encryptionKeyRing: ENCRYPTION_KEY_RING, senders }, payload)
  const device = () => prisma.deviceToken.create({ data: { organizationId, userId, platform: 'android', token: randomUUID() } })
  await device()
  assert.equal((await dispatch()).sent, 1)
  assert.equal(fcmPayloads[0]?.body, 'An agent reply is ready.')
  assert(!JSON.stringify(fcmPayloads).includes(secret))
  await device()
  await prisma.channelMember.updateMany({ where: { channelId, userId }, data: { muted: true } })
  assert.equal((await dispatch()).sent, 0)
  await prisma.channelMember.deleteMany({ where: { channelId, userId } })
  assert.equal((await dispatch()).sent, 0)
  assert.equal(fcmPayloads.length, 1)
})

runDatabaseTest('an unstarted return announces its committed interruption without a push', async t => {
  const { prisma, runId, root, events, replies, pushes, deps, payload, context } = await pending(t)
  await withRunExecutorFence(runId, () => terminalizeUnstartedRun(deps, payload, context, 'fixture', {}))
  const messages = await replies()
  assert.deepEqual(messages.map(row => row.id), [root.id])
  assert.match(messages[0]!.content, /couldn’t finish/)
  assert.equal(events.filter(event => event === 'message.reply').length, 1)
  assert.deepEqual(await pushes(), [])
  const run = await prisma.run.findUniqueOrThrow({ where: { id: runId } })
  assert.equal(run.status, 'failed')
  assert.equal(run.executorToken, null)
})
