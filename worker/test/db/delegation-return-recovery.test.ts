import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { QueueRetryAfterError } from '@nessie/runtime'
import { RunAutoContinuationJobPayloadSchema } from '@nessie/schemas'
import { CheckpointEvidenceUnavailable, initialGoalBudget } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'
import { admitDelegationRun } from '../../src/run/delegation/admission.js'
import { sweepAgentDelegations } from '../../src/run/delegation/reconcile.js'
import { finishStoppedReturn } from '../../src/run/delegation/return-recovery.js'
import { stopReturningRun } from '../../src/run/delegation/stop-return.js'
import { startAutoContinuation } from '../../src/run/execute/continuation.js'
import { claimRunForExecution, withRunExecutorFence } from '../../src/run/execute/lifecycle.js'
import { executeRunJob } from '../../src/run/execute/run-job.js'
import { handleRunLoopOutcome } from '../../src/run/execute/run-outcome.js'
import { extendGenericWorkerAssignment } from '../../src/run/generic-worker-continuation.js'
import { runSpawnSubtaskTool } from '../../src/run/subtask-tools.js'
import { pending } from './pending-research-return.js'
import { researchFixture } from './research-return-fixture.js'
import { runDatabaseTest } from './support.js'

type Research = Awaited<ReturnType<typeof pending>>

const spendBudget = async (research: Research, work?: 'spawn' | 'extend' | 'fail') => {
  const { prisma, root, runId, deps, payload, context, planContext, f, assignment } = research
  await prisma.run.update({ where: { id: root.id }, data: { goalBudgetState: initialGoalBudget() } })
  await withRunExecutorFence(runId, async () => {
    assert((await claimRunForExecution(prisma, runId)).claimed)
    if (work) {
      Object.assign(f.context.run, { id: runId, messageId: payload.messageId })
      Object.assign(f.context.runContext!.run, context.run)
      f.context.toolCallId = randomUUID()
      if (work === 'extend') {
        await extendGenericWorkerAssignment(f.context, { assignmentId: assignment.id, capabilityIds: ['knowledge'] })
      } else await runSpawnSubtaskTool(f.context, { role: 'researcher', task: 'Check the second date.' })
      if (work === 'fail') {
        await sweepAgentDelegations(prisma)
        await stopReturningRun(deps, context, 'failed')
        return
      }
    }
    await handleRunLoopOutcome(deps, payload, context, {
      documentStream: { finalizeOutstanding: async () => {} }, handoffLocator: null,
      inference: { runUtility: async () => ({ outputText: 'Check April.', invocations: [] }) },
      invocations: [], loopResult: { exhaustedBudget: 'tokens', finalText: research.secret,
        messages: [], invocations: [], iterations: 1, toolCallsUsed: 1, totalCostCents: 0, totalTokensUsed: 1,
        wallclockMs: 10 },
      planContext, prompt: 'Check April.', reacted: false, setup: { memories: [] }, streamStarted: true,
    } as never)
  })
  return prisma.queueJob.findUnique({ where: { idempotencyKey: `run:continue:return:${runId}` } })
}

for (const mode of ['spawn', 'extend'] as const) {
  runDatabaseTest(mode + ' before budget exhaustion leaves the checkpoint exclusively to child fan-in', async t => {
    const research = await pending(t, mode === 'extend')
    const { prisma, runId, f, pushes, replies } = research
    assert.equal(await spendBudget(research, mode), null)
    await sweepAgentDelegations(prisma)
    const child = await prisma.agentDelegation.findFirstOrThrow({ where: { parentRunId: runId } })
    assert.equal(child.deliveredAt, null)
    await f.complete(await f.childContext(child), 'Research with citation.')
    await sweepAgentDelegations(prisma)
    await sweepAgentDelegations(prisma)
    const returned = await prisma.agentDelegation.findUniqueOrThrow({ where: { id: child.id } })
    assert(returned.deliveredAt)
    const successors = await prisma.run.findMany({ where: { continuationOfRunId: runId } })
    assert.deepEqual(successors.map(row => row.id), [returned.continuationRunId])
    assert.deepEqual(await replies(), [])
    assert.deepEqual(await pushes(), [])
  })
}

runDatabaseTest('failed coordinator stops active descendants and consumes their return', async t => {
  const research = await pending(t)
  const { prisma, runId, replies, pushes } = research
  await spendBudget(research, 'fail')
  const child = await prisma.agentDelegation.findFirstOrThrow({ where: { parentRunId: runId } })
  assert.equal(child.status, 'cancelled')
  assert(child.deliveredAt)
  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: child.targetRunId! } })).status, 'cancelled')
  await sweepAgentDelegations(prisma)
  assert.equal(await prisma.run.count({ where: { continuationOfRunId: runId } }), 0)
  assert.equal((await replies()).length, 1)
  assert.deepEqual(await pushes(), [])
})

runDatabaseTest('settled root consumes late fan-in without creating another coordinator', async t => {
  const { prisma, root, threadId, agentId, assignment, cleanup } = await researchFixture()
  t.after(cleanup)
  await prisma.message.create({ data: { id: root.id, threadId, agentId, role: 'assistant', content: 'Settled' } })
  await sweepAgentDelegations(prisma)
  const late = await prisma.agentDelegation.findUniqueOrThrow({ where: { id: assignment.id } })
  assert(late.deliveredAt)
  assert.equal(late.continuationRunId, null)
  assert.equal(await prisma.run.count({ where: { continuationOfRunId: root.id } }), 0)
})

runDatabaseTest('settled root rejects a queued coordinator before inference', async t => {
  const { prisma, root, threadId, agentId, runId, payload, deps } = await pending(t)
  await prisma.message.create({ data: { id: root.id, threadId, agentId, role: 'assistant', content: 'Settled' } })
  const admitted = await admitDelegationRun(prisma, runId, payload, { humanAuthority: deps.humanAuthorityAdmission })
  assert.equal(admitted, false)
  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: runId } })).status, 'cancelled')
})

const replayStop = async ({ prisma, runId, deps }: Research) => {
  const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: `return-stop:${runId}` } })
  for (let i = 0; i < 2; i++) await finishStoppedReturn(prisma, deps.realtimeTransport, job.payload,
    { humanAuthority: deps.humanAuthorityAdmission })
}

runDatabaseTest('authority deferrals stop even when each deferral increases maxAttempts', async t => {
  const research = await pending(t)
  const { prisma, runId, deps, payload, replies, pushes } = research
  const broken = prisma.$extends({ query: { message: {
    async findUniqueOrThrow() { throw new QueueRetryAfterError('SPECIALIST_AUTHORITY_UNAVAILABLE', 30_000) },
  } } }) as unknown as PrismaClient
  for (let attempt = 1; attempt <= 10; attempt++) {
    const job = executeRunJob({ ...deps, prisma: broken }, structuredClone(payload),
      { attempt, maxAttempts: attempt + 4 })
    if (attempt < 10) await assert.rejects(job, QueueRetryAfterError)
    else await job
    const run = await prisma.run.findUniqueOrThrow({ where: { id: runId } })
    assert.equal(run.status, attempt === 10 ? 'failed' : 'pending')
    assert.equal(run.executorToken, null)
  }
  await replayStop(research)
  assert.equal((await replies()).length, 1)
  assert.deepEqual(await pushes(), [])
})

for (const status of ['pending', 'running']) {
  runDatabaseTest('a failed last stop transaction recovers a ' + status + ' run only after expiry', async t => {
    const research = await pending(t)
    const { prisma, runId, deps, payload, replies, pushes } = research
    const broken = prisma.$extends({ query: {
      agentDelegation: { async findFirst() { throw new Error('synthetic admission failure') } },
      run: { async updateMany({ args, query }) {
        if (args.data.status === 'failed') throw new Error('synthetic last commit failure')
        return query(args)
      } },
    } }) as unknown as PrismaClient
    await assert.rejects(executeRunJob({ ...deps, prisma: broken }, payload, { attempt: 2, maxAttempts: 2 }),
      /last commit failure/)
    const state = () => prisma.run.findUniqueOrThrow({ where: { id: runId } })
    await sweepAgentDelegations(prisma)
    assert.equal((await state()).status, 'pending')
    if (status === 'pending') {
      const expired = await prisma.queueJob.updateMany({ where: { runId, topic: 'run.execute' },
        data: { status: 'processing', lockedUntil: new Date(0), attempt: 3, maxAttempts: 3 } })
      assert.equal(expired.count, 1)
    } else {
      const dead = await prisma.queueJob.updateMany({
        where: { runId, topic: 'run.execute' }, data: { status: 'dead' },
      })
      assert.equal(dead.count, 1)
      await prisma.run.update({ where: { id: runId }, data: {
        status: 'running', executorToken: randomUUID(), executorHeartbeatAt: new Date(),
      } })
      await sweepAgentDelegations(prisma)
      assert.equal((await state()).status, 'running')
      await prisma.run.update({ where: { id: runId }, data: { executorHeartbeatAt: new Date(0) } })
    }
    await Promise.all([sweepAgentDelegations(prisma), sweepAgentDelegations(prisma)])
    assert.equal((await state()).status, 'failed')
    assert.equal((await state()).executorToken, null)
    await replayStop(research)
    assert.equal((await replies()).length, 1)
    assert.deepEqual(await pushes(), [])
  })
}

runDatabaseTest('a page of broken preflights rotates without consuming those results', async t => {
  const { prisma, f, root, cleanup, assignment } = await researchFixture()
  t.after(cleanup)
  const rows = Array.from({ length: 32 }, () => ({
    ...assignment, id: randomUUID(), correlationKey: randomUUID(), updatedAt: new Date(0),
    rootRunId: f.team.runId, parentRunId: f.team.runId, targetRunId: f.team.runId,
  }))
  await prisma.agentDelegation.createMany({ data: rows as never })
  let faults = 0
  const broken = prisma.$extends({ query: { run: { async findUnique({ args, query }) {
    if (args.where.id === f.team.runId) {
      faults++
      throw new Error('synthetic preflight failure')
    }
    return query(args)
  } } } }) as unknown as PrismaClient
  await sweepAgentDelegations(broken)
  assert.equal(faults, 32)
  await sweepAgentDelegations(broken, 1)
  assert.equal(await prisma.run.count({ where: { continuationOfRunId: root.id } }), 1)
  assert.equal(await prisma.agentDelegation.count({ where: { rootRunId: f.team.runId, deliveredAt: null } }), 32)
})

for (const deleted of ['agent', 'question']) {
  runDatabaseTest('a deleted ' + deleted + ' fences stale takeover and clears the task silently', async t => {
    const research = await pending(t)
    const { prisma, seeded, runId, agentId, deps, payload, pushes, replies } = research
    await prisma.run.update({ where: { id: runId }, data: {
      status: 'running', executorToken: randomUUID(), executorHeartbeatAt: new Date(0),
    } })
    await prisma.task.update({ where: { id: payload.taskId }, data: { status: 'in_progress' } })
    if (deleted === 'agent') await prisma.agent.update({ where: { id: agentId }, data: { deletedAt: new Date() } })
    else await prisma.message.update({ where: { id: seeded.messageId }, data: { deletedAt: new Date() } })
    await executeRunJob(deps, payload, { attempt: 1, maxAttempts: 3 })
    const stopped = await prisma.run.findUniqueOrThrow({ where: { id: runId } })
    assert.equal(stopped.status, 'cancelled')
    assert.equal(stopped.executorToken, null)
    assert(stopped.finishedAt)
    assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: payload.taskId } })).status, 'cancelled')
    await replayStop(research)
    assert.deepEqual(await replies(), [])
    assert.deepEqual(await pushes(), [])
  })
}

for (const evidenceLost of [false, true]) {
  runDatabaseTest((evidenceLost ? 'lost checkpoint evidence' : 'a final busy slot') +
    ' ends the budget handover with one guarded notice', async t => {
    const research = await pending(t)
    const { prisma, deps, replies, pushes, agentId, threadId, runId } = research
    const job = await spendBudget(research)
    const payload = RunAutoContinuationJobPayloadSchema.parse(job!.payload)
    if (!evidenceLost) {
      payload.attempt = 12
      await prisma.run.create({ data: { status: 'pending', agentId, threadId } })
    }
    const db = evidenceLost ? prisma.$extends({ query: { runCheckpoint: {
      async updateMany() { throw new CheckpointEvidenceUnavailable() },
    } } }) as unknown as PrismaClient : prisma
    for (let i = 0; i < 2; i++) assert.equal(await startAutoContinuation(db, payload,
      deps.humanAuthorityAdmission, deps.realtimeTransport), null)
    const messages = await replies()
    assert.equal(messages.length, 1)
    assert.match(messages[0]!.content, evidenceLost ? /access changed/ : /couldn’t finish/)
    assert.equal(await prisma.run.count({ where: { continuationOfRunId: runId } }), 0)
    assert.deepEqual(await pushes(), [])
  })
}
