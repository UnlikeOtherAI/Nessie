import { createUoaHumanAdmission } from '@nessie/runtime'
import assert from 'node:assert/strict'
import type { MockScenario } from '@nessie/mock-llm'
import { parseTeamId, PERSON_MESSAGE_AUTHORSHIP, PushDispatchJobPayloadSchema, RunCompletionFollowupJobPayloadSchema,
  RunExecuteJobPayloadSchema } from '@nessie/schemas'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { assertGlobalQueuesQuiet, runDatabaseTest } from './support.js'

// Import worker code only after the deterministic provider URL is installed.
process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'mock-token'
process.env['OPENAI_API_KEY'] = 'mock-token'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

runDatabaseTest('CTO → saved specialist → temporary worker → coordinator runs through the real executor', async () => {
  const { createMockLlmServer, parseScenario } = await import('@nessie/mock-llm')
  let scenario: MockScenario = parseScenario({ name: 'idle', turns: [{ text: 'Ready.', latencyMs: 0 }] })
  const server = await createMockLlmServer({ scenario, mainScenarioResolver: () => scenario })
  process.env['NESSIE_MODEL_BASE_URL'] = `${server.url}/v1`
  const { cleanupScope, seedRun, seedScope, startMockPipeline } = await import('../../test-harness/pipeline.js')
  const { executeRunJob } = await import('../../src/run/execute.js')
  const { createConsumedSourceSink } = await import('../../src/run/execute/disclosure-basis.js')
  const { assertOutboxSourcesShareable } = await import('../../src/run/pa-tools/clients-outbox-tool.js')
  const { sweepAgentDelegations } = await import('../../src/run/delegation/reconcile.js')
  const { ensurePrivateAgentHome } = await import('@nessie/team-admin')
  let pipeline = await startMockPipeline({ workers: 0 })
  let { prisma } = pipeline
  pipeline.deps.humanAuthorityAdmission = createUoaHumanAdmission(prisma)
  await assertGlobalQueuesQuiet(prisma)
  const scope = await seedScope(prisma, 'specialist-run')
  try {
    await prisma.agent.update({ where: { id: scope.agentId }, data: { name: 'CTO', visibility: 'private' } })
    scope.channelId = await prisma.$transaction((tx) => ensurePrivateAgentHome(tx, {
      agentId: scope.agentId, label: 'CTO', organizationId: scope.organizationId,
      ownerUserId: scope.userId, teamId: scope.teamId,
    }))
    const seeded = await seedRun(prisma, scope, 'Plan this task using your specialist team.')
    await prisma.message.update({ where: { id: seeded.messageId }, data: {
      metadata: { authorship: PERSON_MESSAGE_AUTHORSHIP },
    } })
    await prisma.run.update({ where: { id: seeded.runId }, data: { triggerMessageId: seeded.messageId } })
    const specialist = await prisma.agent.create({ data: {
      name: 'Librarian', role: 'researcher', organizationId: scope.organizationId,
      ownerUserId: scope.userId, visibility: 'private', provider: 'openai', model: 'mock-specialist-model',
      teamId: scope.teamId, projectId: scope.projectId,
      systemPrompt: 'Research the assignment and return evidence to the coordinator.',
    } })
    await prisma.agentSpecialist.create({ data: {
      organizationId: scope.organizationId, coordinatorAgentId: scope.agentId, specialistAgentId: specialist.id,
      purpose: 'Search documentation and return cited findings.', createdByUserId: scope.userId,
      targetOwnerUserId: scope.userId, enlistmentActorContext: seeded.payload.actorContext,
    } })
    let temporaryRunId: string | undefined
    const execute = async (runId: string, turns: unknown[]) => {
      scenario = parseScenario({ name: `specialist-${runId}`, turns })
      const job = await prisma.queueJob.findFirstOrThrow({
        where: { topic: 'run.execute', payload: { path: ['runId'], equals: runId } },
      })
      const payload = RunExecuteJobPayloadSchema.parse(job.payload)
      assert.equal(payload.actorContext.actionContext.effectiveUserId, scope.userId)
      if (runId !== seeded.runId && !payload.interactive) {
        const run = await prisma.run.findUniqueOrThrow({ where: { id: runId } })
        if (run.status === 'pending') {
          const consumedSources = createConsumedSourceSink()
          consumedSources.add({ scopeType: 'user', scopeId: scope.userId })
          const context = { prisma, actorContext: payload.actorContext, agentId: run.agentId, agentKind: 'shared',
            channel: { organizationId: scope.organizationId, owningTeamId: scope.teamId, teamId: scope.teamId },
            consumedSources, run: { id: runId, threadId: run.threadId, interactive: false }, runContext: { run },
            humanAuthorityAdmission: pipeline.deps.humanAuthorityAdmission } as unknown as BuiltinToolRuntimeContext
          const check = () => assertOutboxSourcesShareable(context, 'clients_message_prepare')
          if (runId === temporaryRunId) {
            await assert.rejects(check(), /nothing was prepared/, 'a temporary worker has no specialist proof')
          } else {
            assert.equal(await check(), scope.userId, 'the original requester can review the delegated draft')
          }
          assert.equal(consumedSources.requester(), null, 'draft preparation never opens an interactive turn')
          await prisma.message.update({ where: { id: seeded.messageId }, data: { deletedAt: new Date() } })
          await assert.rejects(check(), /nothing was prepared/)
          await prisma.message.update({ where: { id: seeded.messageId }, data: { deletedAt: null } })
        }
      }
      await executeRunJob(pipeline.deps, payload, { attempt: 1, maxAttempts: 3 })
      assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: runId } })).status, 'completed')
    }
    const answer = (text: string) => Array.from({ length: 10 }, () => ({ text, latencyMs: 0 }))
    const load = (operationId: string) => ({ text: '', latencyMs: 0, toolCalls: [{
      toolCallId: `load-${operationId}`, toolName: 'tool_catalog',
      arguments: { action: 'load', operationIds: [operationId] },
    }] })
    await pipeline.enqueueRun(seeded.payload)
    await execute(seeded.runId, [load('agent_specialist_delegate'), { text: '', latencyMs: 0, toolCalls: [{
      toolCallId: 'cto-delegate', toolName: 'agent_specialist_delegate',
      arguments: { agentId: specialist.id, brief: 'Find the implementation constraints.' },
    }] }, { text: 'Waiting for the librarian’s findings.', latencyMs: 0 }])
    await sweepAgentDelegations(prisma)
    const assignment = await prisma.agentDelegation.findFirstOrThrow({ where: { parentRunId: seeded.runId } })
    assert(assignment.targetRunId)
    await execute(assignment.targetRunId, [load('spawn_subtask'), { text: '', latencyMs: 0, toolCalls: [{
      toolCallId: 'librarian-branch', toolName: 'spawn_subtask',
      arguments: { role: 'researcher', task: 'Independently verify the two implementation constraints.' },
    }] }, { text: 'Waiting for the independent check.', latencyMs: 0 }])
    await sweepAgentDelegations(prisma)
    const temporary = await prisma.agentDelegation.findFirstOrThrow({
      where: { parentRunId: assignment.targetRunId, kind: 'temporary' },
    })
    assert(temporary.targetRunId)
    temporaryRunId = temporary.targetRunId
    await execute(temporary.targetRunId, answer('Verified constraints: preserve access and use the existing queue.'))
    await sweepAgentDelegations(prisma)
    const librarianReturn = await prisma.run.findFirstOrThrow({
      where: { continuationOfRunId: assignment.targetRunId },
    })
    await execute(librarianReturn.id, answer('The evidence confirms two constraints: preserve access and reuse the queue.'))
    await sweepAgentDelegations(prisma)
    const coordinatorReturn = await prisma.run.findFirstOrThrow({ where: { continuationOfRunId: seeded.runId } })
    const finalAnswer = 'Plan: preserve access boundaries, implement dispatch through the existing queue, then verify results.'
    const returnJob = await prisma.queueJob.findUniqueOrThrow({
      where: { idempotencyKey: `specialist-return:${seeded.runId}` },
    })
    assert.equal(RunExecuteJobPayloadSchema.parse(returnJob.payload).interactive, false)
    await execute(coordinatorReturn.id, answer(finalAnswer))
    // A fresh executor picks up the unacknowledged queue row, then replays
    // the independently keyed completion work after a second lost ACK.
    await pipeline.stop()
    pipeline = await startMockPipeline({ workers: 0 })
    prisma = pipeline.prisma
    pipeline.deps.humanAuthorityAdmission = createUoaHumanAdmission(prisma)
    await execute(coordinatorReturn.id, answer('This replay must never reach chat.'))
    const { executeRunCompletionFollowup } = await import('../../src/run/execute/completion-followup.js')
    const followup = await prisma.queueJob.findUniqueOrThrow({
      where: { idempotencyKey: `run-completion-followup:${coordinatorReturn.id}` },
    })
    for (let i = 0; i < 2; i++) {
      if (i === 1) await prisma.message.update({ where: { id: seeded.messageId }, data: { deletedAt: new Date() } })
      await executeRunCompletionFollowup(pipeline.deps, RunCompletionFollowupJobPayloadSchema.parse(followup.payload))
    }
    await sweepAgentDelegations(prisma)
    const replies = await prisma.message.findMany({
      where: { threadId: seeded.threadId, agentId: scope.agentId, role: 'assistant' },
    })
    assert.deepEqual(replies.map((reply) => reply.content), [finalAnswer])
    assert.equal(replies[0]?.rootMessageId, seeded.messageId)
    const pushes = await prisma.queueJob.findMany({ where: {
      topic: 'push.dispatch', payload: { path: ['threadId'], equals: seeded.threadId },
    } })
    assert.equal(pushes.length, 1)
    assert.equal(pushes[0]?.idempotencyKey, `push:reply:${seeded.runId}`)
    const push = PushDispatchJobPayloadSchema.parse(pushes[0]?.payload)
    assert.deepEqual(push.recipientUserIds, [scope.userId])
    assert.equal(push.messageId, replies[0]?.id)
    assert.equal(push.rootMessageId, seeded.messageId)
    assert.equal(push.contentVisibility, 'generic')
    assert.equal(push.contentSnippet, '')
    assert.equal(push.genericBody, 'An agent reply is ready.')
    assert.ok(!JSON.stringify(push).includes(finalAnswer))
    assert.equal(await prisma.message.count({ where: {
      agentId: { in: [specialist.id, temporary.targetAgentId] }, role: 'assistant',
    } }), 0)
    const family = await prisma.run.findMany({ where: { delegationRootRunId: seeded.runId } })
    assert.equal(family.length, 5)
    assert(family.every((run) => run.status === 'completed'))
    assert.equal(await prisma.agentDelegation.count({ where: {
      rootRunId: seeded.runId, status: 'completed', deliveredAt: { not: null },
    } }), 2)
    assert(await prisma.tokenLedgerEvent.count({ where: { runId: { in: family.map((run) => run.id) } } }) >= 5)
  } finally {
    const allRuns = await prisma.run.findMany({ where: { agent: { organizationId: scope.organizationId } } })
    await cleanupScope(prisma, pipeline.pool, scope, allRuns.map((run) => run.id))
    await pipeline.stop()
    await server.close()
  }
})

runDatabaseTest('a new owner turn reopens a failed setup that discovered an unbound child', async () => {
  const { cleanupScope, seedRun, seedScope, startMockPipeline } = await import('../../test-harness/pipeline.js')
  const { createOutcomeJob, getOutcomeJobRecord } = await import('@nessie/team-admin')
  const { createConsumedSourceSink } = await import('../../src/run/execute/disclosure-basis.js')
  const { runOutcomeJobOpenTool } = await import('../../src/run/outcome-jobs/open.js')
  const { runOutcomeJobDiscoverTool } = await import('../../src/run/outcome-jobs/tools.js')
  const pipeline = await startMockPipeline({ workers: 0 })
  const { prisma } = pipeline
  const scope = await seedScope(prisma, 'reopen-setup')
  const { organizationId, userId, teamId, agentId } = scope
  try {
    await prisma.agent.update({ where: { id: agentId }, data: { visibility: 'team' } })
    const child = await prisma.agent.create({ data: {
      organizationId, ownerUserId: userId, teamId, name: 'Prior helper', visibility: 'team', parentAgentId: agentId,
    } })
    const root = await seedRun(prisma, scope, 'Prepare the next batch for review.')
    await assert.rejects(createOutcomeJob(prisma, root.payload.actorContext, {
      leadAgentId: child.id, rootRunId: root.runId, originThreadId: root.threadId,
      title: 'Temporary helper', outcome: 'Must not become a permanent lead',
    }), { code: 'OUTCOME_JOB_LEAD_INVALID' })
    const job = await createOutcomeJob(prisma, root.payload.actorContext, {
      leadAgentId: agentId, rootRunId: root.runId, originThreadId: root.threadId,
      title: 'Drafts', outcome: 'Messages ready for review',
    })
    await prisma.run.update({ where: { id: root.runId }, data: {
      status: 'failed', finishedAt: new Date(), basisScopes: { create: [
        { organizationId, scopeType: 'user', scopeId: userId },
        { organizationId, scopeType: 'agent', scopeId: child.id },
      ] },
    } })
    const again = await seedRun(prisma, scope, 'Can you finish that setup?', 'owner', { threadId: root.threadId })
    const actorContext = again.payload.actorContext
    const consumedSources = createConsumedSourceSink()
    const context = { prisma, actorContext, agentId, consumedSources, channel: {
      id: scope.channelId, organizationId, owningTeamId: teamId, projectId: scope.projectId,
    }, run: { id: again.runId, threadId: again.threadId, messageId: again.messageId, interactive: true },
    } as unknown as BuiltinToolRuntimeContext
    assert.equal((await getOutcomeJobRecord(prisma, actorContext, job.id)).requesterUserId, userId)
    const reopened = await runOutcomeJobOpenTool(context, {})
    assert.equal(JSON.parse(reopened.outputPreview).jobId, job.id)
    assert(consumedSources.list().some(s => s.scopeType === 'agent' && s.scopeId === child.id))
    const current = await prisma.run.findUniqueOrThrow({ where: { id: again.runId } })
    assert.equal(current.outcomeJobId, job.id)
    assert(current.triggerDeliveryId)
    const delivery = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: current.triggerDeliveryId } })
    assert.equal((delivery.payload as { actorId: string }).actorId, userId)
    const discovery = await runOutcomeJobDiscoverTool(context, { jobId: job.id })
    assert(!discovery.outputPreview.includes(child.id), 'a new setup lists only eligible agents')
    const privateRoom = await prisma.channel.create({ data: {
      organizationId, teamId, projectId: scope.projectId, visibility: 'private', slug: 'closed', label: 'Closed',
    } })
    await prisma.agentBinding.create({ data: { agentId: child.id, channelId: privateRoom.id } })
    await prisma.guestSetup.create({ data: { userId, teamId } })
    const { buildVisibleAgentWhere } = await import('@nessie/db')
    const adminView = buildVisibleAgentWhere({ organizationId, teamId, userId }, true)
    const visibleChild = () => prisma.agent.count({ where: { id: child.id, AND: [adminView] } })
    assert.equal(await visibleChild(), 0, 'guest cannot see a private room through an admin role')
    await prisma.guestSetup.delete({ where: { teamId_userId: { teamId, userId } } })
    assert.equal(await visibleChild(), 1, 'current owner can still read the historical child')

    const otherProject = await prisma.project.create({ data: { organizationId, name: 'Other team' } })
    const other = await prisma.team.create({ data: { projectId: otherProject.id, name: 'Other team',
      members: { create: { userId, role: 'owner' } } } })
    const { prepareLocalFixtureActor } = await import('../../test-harness/local-human-authority.js')
    const otherActor = await prepareLocalFixtureActor(prisma, {
      ...actorContext, tenant: { ...actorContext.tenant, teamId: parseTeamId(other.id) },
      actionContext: { ...actorContext.actionContext, teamId: parseTeamId(other.id) },
    })
    await assert.rejects(runOutcomeJobOpenTool({ ...context, actorContext: otherActor }, { jobId: job.id }),
      { statusCode: 404 })
    await prisma.organizationMember.update({ where: { organizationId_userId: { organizationId, userId } },
      data: { role: 'member' } })
    await assert.rejects(runOutcomeJobOpenTool(context, { jobId: job.id }), /no longer readable/)
  } finally {
    await cleanupScope(prisma, pipeline.pool, scope, [])
    await pipeline.stop()
  }
})
