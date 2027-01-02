import { randomUUID } from 'node:crypto'
import { initialGoalBudget } from '@nessie/team-admin'
import { stopReturningRun } from '../../src/run/delegation/stop-return.js'
import { claimRunForExecution, loadRunContext, withRunExecutorFence } from '../../src/run/execute/lifecycle.js'
import { handleRunLoopOutcome } from '../../src/run/execute/run-outcome.js'
import { extendGenericWorkerAssignment } from '../../src/run/generic-worker-continuation.js'
import { runSpawnSubtaskTool } from '../../src/run/subtask-tools.js'
import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { createUoaHumanAdmission } from '@nessie/runtime'
import { sweepAgentDelegations } from '../../src/run/delegation/reconcile.js'
import { completeRunExecution } from '../../src/run/execute/completion.js'
import { buildCancelStopNotice, finalizeCancelledRun } from '../../src/run/execute/cancel-stop.js'
import type { ExecutionDependencies } from '../../src/run/execute/types.js'
import { createWorkerHumanAuthority } from '../../src/run/human-authority.js'
import { researchFixture } from './research-return-fixture.js'
import { ensureRunPlanContext } from '../../src/run/plans.js'

export const pending = async (t: TestContext, park = false, uoa = false) => {
  const fixture = await researchFixture(park, uoa)
  const { prisma, root, child, threadId, secret } = fixture
  t.after(fixture.cleanup)
  await sweepAgentDelegations(prisma, 32, fixture.authority?.admission)
  const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: `specialist-return:${root.id}` } })
  const payload = RunExecuteJobPayloadSchema.parse(job.payload)
  const runId = payload.runId
  const events: string[] = []
  const deps = { prisma, humanAuthorityAdmission: fixture.authority?.admission ?? createUoaHumanAdmission(prisma),
    realtimeTransport: {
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

type Research = Awaited<ReturnType<typeof pending>>

export const spendBudget = async (research: Research, work?: 'spawn' | 'extend' | 'fail' | 'pause') => {
  const { prisma, root, runId, deps, payload, context, planContext, f, assignment } = research
  await prisma.run.update({ where: { id: root.id }, data: { goalBudgetState: initialGoalBudget() } })
  await withRunExecutorFence(runId, async () => {
    assert((await claimRunForExecution(prisma, runId)).claimed)
    if (work === 'pause') {
      await prisma.run.update({ where: { id: runId }, data: { pauseRequestedAt: new Date() } })
    } else if (work) {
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
      invocations: [], loopResult: { paused: work === 'pause', exhaustedBudget: work === 'pause' ? undefined : 'tokens',
        finalText: research.secret,
        messages: [], invocations: [], iterations: 1, toolCallsUsed: 1, totalCostCents: 0, totalTokensUsed: 1,
        wallclockMs: 10 },
      planContext, prompt: 'Check April.', reacted: false, setup: { memories: [] }, streamStarted: true,
    } as never)
  })
  return prisma.queueJob.findUnique({ where: { idempotencyKey: `run:continue:return:${runId}` } })
}
