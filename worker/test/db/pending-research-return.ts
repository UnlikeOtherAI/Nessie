import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { createUoaHumanAdmission } from '@nessie/runtime'
import { sweepAgentDelegations } from '../../src/run/delegation/reconcile.js'
import { completeRunExecution } from '../../src/run/execute/completion.js'
import { buildCancelStopNotice, finalizeCancelledRun } from '../../src/run/execute/cancel-stop.js'
import { loadRunContext } from '../../src/run/execute/lifecycle.js'
import type { ExecutionDependencies } from '../../src/run/execute/types.js'
import { createWorkerHumanAuthority } from '../../src/run/human-authority.js'
import { researchFixture } from './research-return-fixture.js'
import { ensureRunPlanContext } from '../../src/run/plans.js'

export const pending = async (t: TestContext, park = false) => {
  const fixture = await researchFixture(park)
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
