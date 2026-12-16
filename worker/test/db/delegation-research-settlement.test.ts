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
import { ensureRunPlanContext } from '../../src/run/plans.js'
import { handleRunLoopOutcome } from '../../src/run/execute/run-outcome.js'
import { startAutoContinuation } from '../../src/run/execute/continuation.js'
import { executeRunJob } from '../../src/run/execute/run-job.js'
import { finishStoppedReturn } from '../../src/run/delegation/return-recovery.js'
import { RunAutoContinuationJobPayloadSchema } from '@nessie/schemas'
import { initialGoalBudget, resumeSuspendedRun } from '@nessie/team-admin'
import { admitDelegationRun } from '../../src/run/delegation/admission.js'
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
  const planContext = await ensureRunPlanContext(prisma, {
    agentId: fixture.agentId, channelId: fixture.channelId, createdByActorId: fixture.userId,
    createdByActorType: 'user', goal: fixture.question, organizationId: fixture.organizationId, runId,
  })
  const complete = (db = prisma) => completeRunExecution({ ...deps, prisma: db }, payload, context,
    planContext,
    { invocations: [], iterations: 1, memories: [], responseText: secret, toolCallsUsed: 0 })
  const cancel = (db = prisma) => finalizeCancelledRun({ ...deps, prisma: db }, payload, context, null,
    { invocations: [], hadPartialText: true, responseText: secret, notice: buildCancelStopNotice(true) })
  return { ...fixture, planContext, context, complete, cancel, events, refresh, payload, deps, pushes, replies, runId }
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
      if (mode === 'cancellation') await assert.rejects(cancel(broken), /simulated process exit at terminal write/)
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

runDatabaseTest('a committed Stop beats later successful research settlement', async t => {
  const { prisma, runId, complete, replies, pushes, secret } = await pending(t)
  await withRunExecutorFence(runId, async () => {
    assert((await claimRunForExecution(prisma, runId)).claimed)
    await prisma.run.update({ where: { id: runId }, data: { cancelRequestedAt: new Date() } })
    await complete()
  })
  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: runId } })).status, 'cancelled')
  assert.deepEqual(await pushes(), [])
  assert.equal((await replies()).length, 1)
  assert(!JSON.stringify(await replies()).includes(secret))
})

runDatabaseTest('a composer key cannot settle a research return', async t => {
  const { prisma, threadId, userId, runId, root, complete, replies, pushes } = await pending(t)
  await prisma.message.create({ data: { threadId, userId, role: 'user', content: 'Another question',
    clientMessageId: `run-reply:${root.id}` } })
  await withRunExecutorFence(runId, async () => {
    assert((await claimRunForExecution(prisma, runId)).claimed)
    await complete()
  })
  assert.deepEqual((await replies()).map(row => [row.id, row.clientMessageId]), [[root.id, null]])
  assert.equal((await pushes()).length, 1)
})

for (const mode of ['pause', 'budget', 'budget revoked']) {
  runDatabaseTest(mode + ' hands research back without spending the final answer', async t => {
    const { prisma, threadId, userId, runId, root, replies, pushes, secret, calendar, deps, context,
      payload, planContext, organizationId } = await pending(t)
    const pause = mode === 'pause'
    await prisma.run.update({ where: { id: root.id }, data: { goalBudgetState: initialGoalBudget() } })
    await withRunExecutorFence(runId, async () => {
      assert((await claimRunForExecution(prisma, runId)).claimed)
      if (pause) await prisma.run.update({ where: { id: runId }, data: { pauseRequestedAt: new Date() } })
      await handleRunLoopOutcome(deps, payload, context, {
        documentStream: { finalizeOutstanding: async () => {} }, handoffLocator: null,
        inference: { runUtility: async () => ({ outputText: 'Check April.', invocations: [] }) },
        invocations: [], loopResult: { paused: pause, exhaustedBudget: pause ? undefined : 'tokens',
          finalText: mode === 'budget revoked' ? '' : secret, messages: [], invocations: [], iterations: 1,
          toolCallsUsed: 1, totalCostCents: 0, totalTokensUsed: 1, wallclockMs: 10 },
        planContext, prompt: 'Check April.', reacted: false, setup: { memories: [] }, streamStarted: true,
      } as never)
    })
    assert.deepEqual(await pushes(), [])
    const interim = await replies()
    assert.deepEqual(interim.map(row => row.id), pause ? [runId] : [])
    assert(!JSON.stringify(interim).includes(secret))
    const next = pause ? (await prisma.$transaction(tx => resumeSuspendedRun(tx, {
      runId, suspendedStatus: null, organizationId, resumeActorContext: payload.actorContext,
      resumedByUserId: userId, interactive: true, triggerMessageId: payload.messageId, queueKeyPrefix: 'run:resume-fixture',
    }))).runId : await startAutoContinuation(prisma, RunAutoContinuationJobPayloadSchema.parse(
      (await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: `run:continue:return:${runId}` } })).payload),
    deps.humanAuthorityAdmission)
    assert(next)
    const resumed = await prisma.run.findUniqueOrThrow({ where: { id: next } })
    assert.equal(resumed.delegationRootRunId, root.id)
    assert.equal(resumed.threadId, threadId)
    const job = await prisma.queueJob.findFirstOrThrow({ where: {
      topic: 'run.execute', payload: { path: ['runId'], equals: next },
    } })
    const remaining = RunExecuteJobPayloadSchema.parse(job.payload)
    assert(!remaining.interactive)
    await createWorkerHumanAuthority(deps, remaining.actorContext)()
    const final = await loadRunContext(prisma, remaining)
    assert(final?.conversationReturn)
    if (mode === 'budget revoked') {
      await prisma.channelMember.deleteMany({ where: { channelId: calendar.id, userId } })
      assert.equal(await admitDelegationRun(prisma, next, remaining, {
        humanAuthority: deps.humanAuthorityAdmission,
      }), false)
      assert.match((await replies())[0]!.content, /access changed/)
      assert.deepEqual(await pushes(), [])
      return
    }
    final.consumedSources = context.consumedSources
    final.replyRootMessageId = final.conversationReturn.target.rootMessageId
    await withRunExecutorFence(next, async () => {
      assert((await claimRunForExecution(prisma, next)).claimed)
      await completeRunExecution(deps, remaining, final, planContext,
        { invocations: [], iterations: 1, memories: [], responseText: secret, toolCallsUsed: 0 })
    })
    assert.deepEqual((await replies()).filter(row => row.content === secret).map(row => row.id), [root.id])
    assert.equal((await pushes()).length, 1)
  })
}

for (const mode of ['cancelled', 'failed']) {
  runDatabaseTest(mode + ' claimed research replays a content-free end marker', async t => {
    const { prisma, runId, agentId, threadId, context, deps, payload, cancel } = await pending(t)
    await withRunExecutorFence(runId, async () => {
      assert((await claimRunForExecution(prisma, runId)).claimed)
      if (mode === 'cancelled') await cancel()
      else await handleRunExecutionFailure(deps, payload, context,
        { error: new Error('synthetic inference failure'), planContext: null, streamStarted: true })
    })
    const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: `return-stop:${runId}` } })
    const seen: unknown[][] = []
    const transport = { ...deps.realtimeTransport, publishSse: async (...args: unknown[]) => { seen.push(args) } }
    for (let i = 0; i < 2; i++) await finishStoppedReturn(prisma, transport as never, job.payload, {})
    assert.deepEqual(seen.filter(event => event[1] === 'stream.done'), Array(2).fill([
      threadId, 'stream.done', { runId, agentId }, { idempotencyKey: `return-stop:${runId}:stream-done` },
    ]))
  })
}

runDatabaseTest('a return lookup outage retries then fences the run and durably recovers the notice', async t => {
  const { prisma, runId, deps, payload, replies, pushes } = await pending(t)
  const broken = prisma.$extends({ query: { agentDelegation: {
    async findFirst() { throw new Error('synthetic outage') },
  } } }) as unknown as PrismaClient
  for (const attempt of [1, 2]) {
    await assert.rejects(executeRunJob({ ...deps, prisma: broken }, payload, { attempt, maxAttempts: 2 }),
      /Return admission lookup failed/)
    const run = await prisma.run.findUniqueOrThrow({ where: { id: runId } })
    assert.equal(run.status, attempt === 1 ? 'pending' : 'failed')
    assert.equal(run.executorToken, null)
  }
  const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: `return-stop:${runId}` } })
  for (let i = 0; i < 2; i++) await finishStoppedReturn(prisma, deps.realtimeTransport, job.payload,
    { humanAuthority: deps.humanAuthorityAdmission })
  assert.equal((await replies()).length, 1)
  assert.match((await replies())[0]!.content, /couldn’t finish/)
  assert.deepEqual(await pushes(), [])
})

runDatabaseTest('denial of the derived coordinator authority settles before inference', async t => {
  const { prisma, runId, payload, replies, pushes } = await pending(t)
  const admission = createUoaHumanAdmission(prisma)
  let refused = false
  const admitted = await admitDelegationRun(prisma, runId, RunExecuteJobPayloadSchema.parse(payload), {
    humanAuthority: { ...admission, prepare: async (scope, options) => {
      if (options?.minRemainingMs) return admission.prepare(scope, options)
      refused = true
      return { decision: { status: 'denied', interactionRequired: true } }
    } },
  })
  assert(refused)
  assert.equal(admitted, false)
  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: runId } })).status, 'cancelled')
  assert.match((await replies())[0]!.content, /access changed/)
  assert.deepEqual(await pushes(), [])
})

runDatabaseTest('a persistent refusal write error exhausts retries without leaving a pending return', async t => {
  const { prisma, deps, payload, calendar, userId, runId, replies, pushes } = await pending(t)
  await prisma.channelMember.deleteMany({ where: { channelId: calendar.id, userId } })
  const broken = prisma.$extends({ query: { message: {
    async create() { throw new Error('synthetic publication fault') },
  } } }) as unknown as PrismaClient
  for (const attempt of [1, 2]) {
    await assert.rejects(executeRunJob({ ...deps, prisma: broken }, payload, { attempt, maxAttempts: 2 }),
      /synthetic publication fault/)
    const run = await prisma.run.findUniqueOrThrow({ where: { id: runId } })
    assert.equal(run.status, attempt === 1 ? 'pending' : 'failed')
    assert.equal(run.executorToken, null)
  }
  assert.deepEqual(await replies(), [])
  assert.deepEqual(await pushes(), [])
  const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: `return-stop:${runId}` } })
  await finishStoppedReturn(prisma, deps.realtimeTransport, job.payload, {
    humanAuthority: deps.humanAuthorityAdmission,
  })
  assert.equal((await replies()).length, 1)
})
