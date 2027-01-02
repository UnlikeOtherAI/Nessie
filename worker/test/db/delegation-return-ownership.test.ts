import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after } from 'node:test'
import type { Prisma, PrismaClient } from '@prisma/client'
import { QueueRetryAfterError, type HumanAuthorityAdmission } from '@nessie/runtime'
import { resumeSuspendedRun } from '@nessie/team-admin'
import { AuthorizedActionContextSchema, captureActorAuthorityReference,
  RunAutoContinuationJobPayloadSchema, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { createContextManifest, hashJsonValue } from '@deep/agent'
import { createMockLlmServer, parseScenario } from '@nessie/mock-llm'
import { runDatabaseTest } from './support.js'

// The worker freezes the provider route during import. Start the local
// provider first, including when a regression allows inference to begin.
let inference = 0
if (process.env.DATABASE_URL) {
  const scenario = parseScenario({ name: 'refused', turns: [{ text: 'Unexpected reply', latencyMs: 0 }] })
  const server = await createMockLlmServer({ scenario, mainScenarioResolver: ({ isMain }) => {
    if (isMain) inference++
    return scenario
  } })
  after(() => server.close())
  process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
  process.env['NESSIE_MODEL_NAME'] = 'fixture-parent'
  process.env['NESSIE_MODEL_API_KEY'] = 'mock-token'
  process.env['OPENAI_API_KEY'] = 'mock-token'
  process.env['NESSIE_MODEL_BASE_URL'] = server.url + '/v1'
  process.env['NESSIE_DB_URL'] = process.env.DATABASE_URL
}

const { HumanAuthorityDeferredError, createWorkerHumanAuthority } = await import('../../src/run/human-authority.js')
const { authorizeContextSources } = await import('../../src/run/execute/context-source-authority.js')
const { admitDelegationRun } = await import('../../src/run/delegation/admission.js')
const { finishStoppedReturn, recoverReturnError } = await import('../../src/run/delegation/return-recovery.js')
const { sweepAgentDelegations } = await import('../../src/run/delegation/reconcile.js')
const { startAutoContinuation } = await import('../../src/run/execute/continuation.js')
const { loadRunContext, claimRunForExecution, withRunExecutorFence } =
  await import('../../src/run/execute/lifecycle.js')
const { admitReplyCheckpoint } = await import('../../src/run/execute/reply-checkpoint-admission.js')
const { executeRunJob } = await import('../../src/run/execute/run-job.js')
const { createConsumedSourceSink } = await import('../../src/run/execute/disclosure-basis.js')
const { sourceReceiptFromSink } = await import('../../src/run/execute/context-source-receipt.js')
const { seedRun, startMockPipeline } = await import('../../test-harness/pipeline.js')
const { pending, spendBudget } = await import('./pending-research-return.js')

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

type CheckpointSource = 'basis' | 'disclosure' | 'receipt' | 'message' | 'investigation'

const successor = async (research: Research, kind: CheckpointSource, pause = false) => {
  const { prisma, organizationId, userId, teamId, projectId, runId, deps, payload } = research
  const job = await spendBudget(research, pause ? 'pause' : undefined)
  const checkpoint = await prisma.runCheckpoint.findUniqueOrThrow({ where: { runId } })
  // Only the predecessor saw this source. The original fan-in message carries no trace of it.
  const extra = await prisma.channel.create({ data: { organizationId, teamId, projectId,
    label: 'Extra source', slug: randomUUID(), visibility: 'private', members: { create: [{ userId }] } } })
  if (kind === 'basis') await prisma.runBasisScope.create({ data: {
    runId, organizationId, scopeType: 'channel', scopeId: extra.id,
  } })
  else if (kind === 'disclosure') await prisma.runCheckpointDisclosureSource.create({ data: {
    checkpointId: checkpoint.id, sourceAuthorUserId: userId, sourceChannelId: extra.id, organizationId,
  } })
  const next = pause ? (await prisma.$transaction(tx => resumeSuspendedRun(tx, {
    runId, suspendedStatus: null, organizationId, resumeActorContext: payload.actorContext,
    resumedByUserId: userId, interactive: true, triggerMessageId: payload.messageId,
    queueKeyPrefix: 'run:resume-fixture',
  }))).runId : await startAutoContinuation(prisma, RunAutoContinuationJobPayloadSchema.parse(job!.payload),
    deps.humanAuthorityAdmission)
  assert(next)
  assert.equal((await prisma.runCheckpoint.findUniqueOrThrow({ where: { runId } })).consumedByRunId, next)
  const queued = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute', runId: next } })
  const revoke = async () => {
    const removed = await prisma.channelMember.deleteMany({ where: { channelId: extra.id, userId } })
    assert.equal(removed.count, 1)
  }
  return { next, revoke, extra, queued: RunExecuteJobPayloadSchema.parse(queued.payload) }
}

const assertRefusal = async (research: Research, next: string) => {
  const { prisma, root, replies, pushes, secret, projectId } = research
  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: next } })).status, 'cancelled')
  const messages = await replies()
  // A pause can have its own Continue control. Only one final message may land.
  const notices = messages.filter(row => row.id !== research.runId)
  assert.deepEqual(notices.map(row => row.id), [root.id])
  assert.match(notices[0]!.content, /access changed/)
  assert(!JSON.stringify(messages).includes(secret))
  assert.deepEqual(await pushes(), [])
  assert.equal(await prisma.runInvocation.count({ where: { runId: next } }), 0)
  assert.equal(await prisma.toolCall.count({ where: { runId: next, toolName: 'kb_document_compose' } }), 0)
  // First setup provisions the fixture agent's identity and working rules.
  // Every project document must remain absent, even outside the target space.
  const pages = await prisma.knowledgePage.findMany({ where: { projectId },
    select: { documentRole: true, coreDocumentFor: { select: { agentId: true } } } })
  for (const page of pages) {
    assert.equal(page.coreDocumentFor?.agentId, research.agentId)
    assert(['identity', 'working_rules'].includes(page.documentRole))
  }
}

for (const kind of ['basis', 'disclosure'] as const) {
  runDatabaseTest('budget successor recovery checks the consumed checkpoint ' + kind, async t => {
    const research = await pending(t)
    const { prisma, deps, replies, pushes } = research
    const { next, revoke } = await successor(research, kind)
    await revoke()
    await assert.rejects(recoverReturnError(prisma, next, { attempt: 1, maxAttempts: 1 },
      new Error('setup interruption')), /setup interruption/)
    const recovery = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: `return-stop:${next}` } })
    await finishStoppedReturn(prisma, deps.realtimeTransport, recovery.payload, {
      humanAuthority: deps.humanAuthorityAdmission,
    })
    assert.match((await replies())[0]!.content, /access changed/)
    assert.deepEqual(await pushes(), [])
  })

  for (const mode of ['budget', 'pause']) {
    runDatabaseTest(mode + ' successor refuses revoked checkpoint ' + kind + ' before inference or tools', async t => {
      const research = await pending(t)
      const { prisma, deps, agentId } = research
      await prisma.agent.update({ where: { id: agentId }, data: { toolPolicy: { kb_document_compose: true } } })
      const { next, revoke, queued } = await successor(research, kind, mode === 'pause')
      await revoke()
      assert.equal(await admitDelegationRun(prisma, next, queued, {
        humanAuthority: deps.humanAuthorityAdmission, realtimeTransport: deps.realtimeTransport,
      }), false)
      await executeRunJob(deps, queued, { attempt: 1, maxAttempts: 3 })
      assert.equal(await admitDelegationRun(prisma, next, queued), false)
      await assertRefusal(research, next)
    })
  }
}

runDatabaseTest('a specialist defers only while the original room sharer cannot be checked', async t => {
  const { prisma, f, authority, context, payload, deps, organizationId, teamId,
    projectId, channelId, threadId, userId } = await pending(t, false, true)
  assert(authority && context.conversationReturn)
  const sharer = f.team.memberId
  assert.notEqual(sharer, userId)
  const original = captureActorAuthorityReference(AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: sharer }, tenant: { organizationId, teamId },
    actionContext: { requestId: randomUUID(), uoaIdentity: { ...authority.identity(userId),
      subject: randomUUID(), assuranceCredentialId: randomUUID() } },
  }))
  const message = await prisma.message.create({ data: { threadId, role: 'assistant', content: 'Shared result',
    basisScopes: { create: { organizationId, scopeType: 'project', scopeId: projectId } },
  } })
  const grant = await prisma.disclosureGrant.create({ data: { organizationId, messageId: message.id,
    grantedByUserId: sharer, grantActorContext: original as unknown as Prisma.InputJsonValue, audienceKind: 'channel', audienceId: channelId } })
  const sink = createConsumedSourceSink()
  sink.recordAdmittedVersion?.({ kind: 'message', id: message.id, version: '1',
    hash: hashJsonValue(message.content), sharedIntoChannelId: channelId, sharedByUserId: sharer })
  let outages = 0
  const real = authority.admission
  const prepare: HumanAuthorityAdmission['prepare'] = async (scope, options) => {
    if (scope.userId !== sharer) return real.prepare(scope, options)
    outages++
    return { decision: { status: 'unavailable' } }
  }
  const admission = Object.assign((scope: Parameters<typeof real>[0]) => real(scope),
    { prepare, consume: real.consume, assuranceResolver: authority.resolver })
  await createWorkerHumanAuthority({ ...deps, humanAuthorityAdmission: admission }, payload.actorContext)()
  const check = () => authorizeContextSources(deps, payload, context, [sourceReceiptFromSink('prior', sink)])
  await assert.rejects(check, error => error instanceof HumanAuthorityDeferredError
    && error.authorityStatus === 'unavailable' && error.delayMs === 30_000)
  assert.equal(outages, 1)
  await prisma.disclosureGrant.update({ where: { id: grant.id }, data: { revokedAt: new Date() } })
  await assert.rejects(check, /retained conversation share was revoked/)
  assert.equal(outages, 1)
})

// Change access as loadRunContext starts, after delegation admission. The
// stored view is valid, so an absent predecessor cannot explain a refusal.
for (const kind of ['basis', 'disclosure', 'receipt', 'message', 'investigation'] as const) {
  runDatabaseTest('successor setup stops on unreadable checkpoint ' + kind + ' after admission', async t => {
    const research = await pending(t)
    const { prisma, runId, teamId, userId, agentId } = research
    const { next, revoke, extra, queued } = await successor(research, kind)
    const sink = createConsumedSourceSink()
    if (kind === 'receipt') sink.add({ scopeType: 'channel', scopeId: extra.id })
    const missingMessage = randomUUID()
    if (kind === 'message') {
      // The retained message is gone. No channel-level basis alone can detect this.
      sink.recordAdmittedVersion?.({ kind: 'message', id: missingMessage, version: '1', hash: 'b'.repeat(64) })
    }
    const scope = { principal: `user:${userId}`, team: teamId, work: runId }
    const receipts = kind === 'investigation' ? [{
      questionId: randomUUID(), sourceMessageId: randomUUID(), evidenceHash: 'a'.repeat(64),
    }] : []
    await prisma.run.update({ where: { id: runId }, data: { contextView: {
      version: 1, sourceReceipts: [sourceReceiptFromSink('prior', sink)],
      investigations: { revision: 1, receipts, inherited: [], blocks: {} },
      manifest: createContextManifest({ revision: 1, strategy: 'standard', policyRevision: 'standard:1',
        scope, blocks: [] }),
    } } })
    await prisma.agent.update({ where: { id: agentId }, data: { toolPolicy: { kb_document_compose: true } } })
    let admitted = false, readClaim = false
    const db = prisma.$extends({ query: {
      run: { async findUnique({ args, query }) {
        if (!admitted && args.where.id === next && args.include?.agent) {
          await revoke()
          admitted = true
        }
        return query(args)
      } },
      runCheckpoint: { async findFirst({ args, query }) {
        if (args.where?.consumedByRunId === next) readClaim = true
        return query(args)
      } },
    } }) as unknown as PrismaClient
    const before = inference
    const localFetch = globalThis.fetch
    t.mock.method(globalThis, 'fetch', (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const endpoint = new URL(url instanceof Request ? url.url : url)
      assert.equal(endpoint.origin, new URL(process.env['NESSIE_MODEL_BASE_URL']!).origin)
      return localFetch(url, init)
    })
    const pipeline = await startMockPipeline({ workers: 0 })
    t.after(() => pipeline.stop())
    if (kind === 'message') {
      // Interrupt a retained message check after the claim. The same successor
      // must get the next attempt and cancel only after the missing row is known.
      const outage = new HumanAuthorityDeferredError('unavailable')
      const priorReplies = await research.replies()
      const interrupted = db.$extends({ query: { message: { async findFirst({ args, query }) {
        if (args.where?.id === missingMessage) throw outage
        return query(args)
      } } } }) as unknown as PrismaClient
      await assert.rejects(executeRunJob({ ...pipeline.deps, prisma: interrupted },
        structuredClone(queued), { attempt: 1, maxAttempts: 3 }), error => error === outage)
      const held = await prisma.run.findUniqueOrThrow({ where: { id: next } })
      assert.equal(held.status, 'running')
      assert.equal(held.executorToken, null)
      assert.ok(held.setupRetryAt)
      assert.deepEqual(held.setupRetryAt, held.startedAt)
      assert.equal((await prisma.runCheckpoint.findUniqueOrThrow({ where: { runId } })).consumedByRunId, next)
      assert.equal(inference, before)
      assert.deepEqual(await research.replies(), priorReplies)
    }
    await executeRunJob({ ...pipeline.deps, prisma: db }, queued, { attempt: kind === 'message' ? 2 : 1, maxAttempts: 3 })
    assert(admitted && readClaim)
    assert.equal(inference, before)
    await assertRefusal(research, next)
  })
}

runDatabaseTest('a pending return failure honors Stop while it waits for admission', async t => {
  const { commitRunFailure } = await import('../../src/run/execute/failure-commit.js')
  const { deps, context, payload, prisma, runId } = await pending(t)
  await prisma.run.update({ where: { id: runId }, data: { cancelRequestedAt: new Date() } })
  assert.equal(await commitRunFailure(deps, payload, context), false)
  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: runId } })).status, 'cancelled')
  assert.equal((await prisma.task.findFirstOrThrow({ where: { runId } })).status, 'cancelled')
})

runDatabaseTest('a late preclaim failure cannot take over a silent successor returning research', async t => {
  const { commitRunFailure } = await import('../../src/run/execute/failure-commit.js')
  const { deps, context, payload, prisma, runId, replies } = await pending(t)
  const token = randomUUID()
  const observed = randomUUID()
  await prisma.run.update({ where: { id: runId }, data: {
    status: 'running', executorToken: token, executorHeartbeatAt: new Date(Date.now() - 600_000),
  } })
  for (const pickup of [{}, { recoverFromToken: observed }]) {
    await assert.rejects(commitRunFailure(deps, payload, { ...context, ...pickup }), { name: 'RunFencedError' })
    const { withRunExecutorFence, rememberRunPickup } = await import('../../src/run/execute/lifecycle.js')
    const { recoverReturnError } = await import('../../src/run/delegation/return-recovery.js')
    await withRunExecutorFence(runId, async () => {
      rememberRunPickup(runId, pickup)
      await assert.rejects(recoverReturnError(prisma, runId, { attempt: 3, maxAttempts: 3 },
        new Error('late admission failure')), { name: 'RunFencedError' })
    })
    const current = await prisma.run.findUniqueOrThrow({ where: { id: runId } })
    assert.equal(current.status, 'running')
    assert.equal(current.executorToken, token)
    assert.deepEqual(await replies(), [])
  }
})
