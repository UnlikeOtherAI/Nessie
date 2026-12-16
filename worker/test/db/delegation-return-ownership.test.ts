import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { QueueRetryAfterError } from '@nessie/runtime'
import { RunAutoContinuationJobPayloadSchema } from '@nessie/schemas'
import { finishStoppedReturn, recoverReturnError } from '../../src/run/delegation/return-recovery.js'
import { sweepAgentDelegations } from '../../src/run/delegation/reconcile.js'
import { startAutoContinuation } from '../../src/run/execute/continuation.js'
import { loadRunContext, claimRunForExecution, withRunExecutorFence } from '../../src/run/execute/lifecycle.js'
import { admitReplyCheckpoint } from '../../src/run/execute/reply-checkpoint-admission.js'
import { executeRunJob } from '../../src/run/execute/run-job.js'
import { seedRun } from '../../test-harness/pipeline.js'
import { pending, spendBudget } from './pending-research-return.js'
import { runDatabaseTest } from './support.js'

type Research = Awaited<ReturnType<typeof pending>>

const dashboard = async ({ prisma, organizationId, projectId, userId, channelId }: Research) => {
  const board = await prisma.dashboard.create({ data: {
    organizationId, projectId, title: 'Plans', createdByType: 'user', createdBy: userId,
  } })
  await prisma.channel.update({ where: { id: channelId }, data: { dashboardId: board.id } })
}

for (const kind of ['outcome', 'PA', 'dashboard']) {
  runDatabaseTest(kind + ' keeps its authority deferrals after ten claims without stopping its root', async t => {
    const research = await pending(t)
    const { prisma, runId, root, agentId, userId, organizationId, threadId, assignment } = research
    if (kind === 'dashboard') await dashboard(research)
    else if (kind === 'PA') {
      await prisma.run.update({ where: { id: root.id }, data: { principalUserId: userId } })
    } else {
      const job = await prisma.outcomeJob.create({ data: {
        organizationId, requesterUserId: userId, originThreadId: threadId, rootRunId: root.id,
        leadAgentId: agentId, title: 'Outcome fixture', outcome: 'Compare dates',
      } })
      await prisma.run.updateMany({ where: { id: { in: [runId, root.id] } }, data: { outcomeJobId: job.id } })
      await prisma.agentDelegation.update({ where: { id: assignment.id }, data: { outcomeJobId: job.id } })
    }
    const deferred = new QueueRetryAfterError('SPECIALIST_AUTHORITY_UNAVAILABLE', 30_000)
    for (const attempt of [10, 11]) {
      await assert.rejects(recoverReturnError(prisma, runId, { attempt, maxAttempts: attempt + 4 }, deferred),
        error => error === deferred)
    }
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: runId } })).status, 'pending')
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: root.id } })).cancelRequestedAt, null)
    assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `return-stop:${runId}` } }), 0)
  })
}

runDatabaseTest('a dashboard setup failure uses the original final-attempt fallback without cancelling its root',
  async t => {
    const research = await pending(t)
    await dashboard(research)
    const { prisma, deps, runId, root, payload } = research
    const broken = prisma.$extends({ query: { run: {
      async findUnique({ args, query }) {
        if (args.where.id === runId && args.include?.agent) throw new Error('synthetic setup error')
        return query(args)
      },
    } } }) as unknown as PrismaClient
    await assert.rejects(executeRunJob({ ...deps, prisma: broken }, payload, { attempt: 3, maxAttempts: 3 }),
      /synthetic setup error/)
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: runId } })).status, 'failed')
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: root.id } })).cancelRequestedAt, null)
    assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `return-stop:${runId}` } }), 0)
  })

const abandon = async ({ prisma, runId }: Research) => {
  await prisma.queueJob.updateMany({ where: { runId, topic: 'run.execute' }, data: { status: 'dead' } })
}

runDatabaseTest('older dashboard orphans never take the research recovery page', async t => {
  const other = await pending(t)
  await dashboard(other)
  const research = await pending(t)
  const { prisma, runId } = research
  await prisma.run.createMany({ data: Array.from({ length: 33 }, () => ({
    agentId: other.agentId, threadId: other.threadId, status: 'pending' as const, createdAt: new Date(0),
    delegationRootRunId: other.root.id, continuationOfRunId: other.root.id,
  })) })
  await abandon(research)
  await sweepAgentDelegations(prisma, 32)
  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: runId } })).status, 'failed')
  assert.equal(await prisma.run.count({ where: { threadId: other.threadId, status: 'pending' } }), 34)
})

runDatabaseTest('a failed orphan repair rotates before the next recovery page', async t => {
  const first = await pending(t)
  const second = await pending(t)
  await abandon(first)
  await abandon(second)
  const { prisma } = second
  await prisma.agentDelegation.update({ where: { id: first.assignment.id }, data: { updatedAt: new Date(0) } })
  let faults = 0
  const broken = prisma.$extends({ query: { run: {
    async findUnique({ args, query }) {
      if (args.where.id === first.runId) {
        faults++
        throw new Error('synthetic orphan read fault')
      }
      return query(args)
    },
  } } }) as unknown as PrismaClient
  await sweepAgentDelegations(broken, 1)
  assert.equal(faults, 1)
  await sweepAgentDelegations(broken, 1)
  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: second.runId } })).status, 'failed')
  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: first.runId } })).status, 'pending')
})

const freshReply = async (research: Research, otherMember: boolean) => {
  const { prisma, f, userId, teamId, projectId, threadId, calendar, runId, deps } = research
  const author = otherMember ? f.team.memberId : userId
  if (otherMember) {
    await prisma.teamMember.create({ data: { teamId, userId: author, role: 'member' } })
    await prisma.projectMember.create({ data: { projectId, userId: author, role: 'member' } })
    await prisma.channelMember.create({ data: { channelId: calendar.id, userId: author } })
  }
  const checkpoint = await prisma.runCheckpoint.findUniqueOrThrow({ where: { runId } })
  // Match both stored anchors as they are after live reply placement.
  // An anchor mismatch alone must not account for this isolation.
  await prisma.run.update({ where: { id: runId }, data: { replyRootMessageId: checkpoint.rootMessageId } })
  const next = await seedRun(prisma, { ...f.team, userId: author }, 'Try again.', otherMember ? 'member' : 'owner',
    { threadId })
  await prisma.run.update({ where: { id: next.runId }, data: { replyRootMessageId: checkpoint.rootMessageId } })
  const context = await loadRunContext(prisma, next.payload)
  assert(context)
  context.replyRootMessageId = checkpoint.rootMessageId
  await admitReplyCheckpoint(deps, next.payload, context)
  const reply = await prisma.run.findUniqueOrThrow({ where: { id: next.runId } })
  assert.equal(reply.continuationOfRunId, null)
  assert.equal(reply.delegationRootRunId, null)
  assert.equal(await prisma.runCheckpoint.count({ where: { consumedByRunId: reply.id } }), 0)
}

runDatabaseTest('another member with source access cannot claim pending research', async t => {
  const research = await pending(t)
  await spendBudget(research)
  await freshReply(research, true)
  const checkpoint = await research.prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: research.runId } })
  assert.equal(checkpoint.consumedByRunId, null)
})

runDatabaseTest('a try-again reply after terminal handover starts independently of the retired checkpoint', async t => {
  const research = await pending(t)
  const { prisma, runId, agentId, threadId, deps } = research
  const job = await spendBudget(research)
  const payload = RunAutoContinuationJobPayloadSchema.parse(job!.payload)
  const busy = await prisma.run.create({ data: { status: 'running', agentId, threadId } })
  await startAutoContinuation(prisma, { ...payload, attempt: 12 }, deps.humanAuthorityAdmission)
  await prisma.run.update({ where: { id: busy.id }, data: { status: 'completed' } })
  await freshReply(research, false)
  assert.equal(await prisma.runCheckpoint.count({ where: { runId, consumedByRunId: null } }), 0)
})

for (const terminal of ['answer', 'stop']) {
  runDatabaseTest(terminal + ' retires unused coordinator notes atomically', async t => {
    const research = await pending(t)
    const { prisma, agentId, threadId, runId, organizationId, complete, cancel } = research
    await prisma.runCheckpoint.create({ data: { agentId, threadId, runId, organizationId,
      note: 'Private coordinator notes', reason: 'tokens' } })
    await withRunExecutorFence(runId, async () => {
      assert((await claimRunForExecution(prisma, runId)).claimed)
      if (terminal === 'answer') await complete()
      else await cancel()
    })
    assert.equal(await prisma.runCheckpoint.count({ where: { runId, consumedByRunId: null } }), 0)
  })
}

runDatabaseTest('a failed final handover notice recovers once after the last queue claim expires', async t => {
  const research = await pending(t)
  const { prisma, runId, deps, agentId, threadId, pushes, replies } = research
  const job = await spendBudget(research)
  const payload = RunAutoContinuationJobPayloadSchema.parse(job!.payload)
  await prisma.run.create({ data: { status: 'pending', agentId, threadId } })
  const broken = prisma.$extends({ query: { message: {
    async create() { throw new Error('synthetic handover notice error') },
  } } }) as unknown as PrismaClient
  await assert.rejects(startAutoContinuation(broken, { ...payload, attempt: 12 }, deps.humanAuthorityAdmission),
    /synthetic handover notice error/)
  const sweep = () => sweepAgentDelegations(prisma, 32, deps.humanAuthorityAdmission, deps.realtimeTransport)
  await sweep()
  assert.deepEqual(await replies(), [])
  await prisma.queueJob.update({ where: { id: job!.id }, data: {
    status: 'processing', attempt: 3, maxAttempts: 3, lockedUntil: new Date(0),
  } })
  await Promise.all([sweep(), sweep()])
  await sweep()
  const messages = await replies()
  assert.equal(messages.length, 1)
  assert.match(messages[0]!.content, /couldn’t finish/)
  assert.equal(await prisma.runCheckpoint.count({ where: { runId, consumedByRunId: null } }), 0)
  assert.equal(await prisma.run.count({ where: { continuationOfRunId: runId } }), 0)
  assert.deepEqual(await pushes(), [])
})

for (const kind of ['basis', 'disclosure']) {
  runDatabaseTest('budget successor recovery checks the consumed checkpoint ' + kind, async t => {
    const research = await pending(t)
    const { prisma, organizationId, userId, teamId, projectId, runId, deps, replies, pushes } = research
    const job = await spendBudget(research)
    const payload = RunAutoContinuationJobPayloadSchema.parse(job!.payload)
    const extra = await prisma.channel.create({ data: { organizationId, teamId, projectId,
      label: 'Extra source', slug: randomUUID(), visibility: 'private', members: { create: [{ userId }] } } })
    if (kind === 'basis') await prisma.runBasisScope.create({ data: {
      runId, organizationId, scopeType: 'channel', scopeId: extra.id,
    } })
    else await prisma.runCheckpointDisclosureSource.create({ data: {
      checkpointId: payload.checkpointId, sourceAuthorUserId: userId, sourceChannelId: extra.id, organizationId,
    } })
    const next = await startAutoContinuation(prisma, payload, deps.humanAuthorityAdmission)
    assert(next)
    await prisma.channelMember.deleteMany({ where: { channelId: extra.id, userId } })
    await assert.rejects(recoverReturnError(prisma, next, { attempt: 1, maxAttempts: 1 },
      new Error('setup interruption')), /setup interruption/)
    const recovery = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: `return-stop:${next}` } })
    await finishStoppedReturn(prisma, deps.realtimeTransport, recovery.payload, {
      humanAuthority: deps.humanAuthorityAdmission,
    })
    assert.match((await replies())[0]!.content, /access changed/)
    assert.deepEqual(await pushes(), [])
  })
}
