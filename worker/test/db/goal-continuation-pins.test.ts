import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { parseGoalMetadata, readGoalRow, createConversationGoal, initialGoalBudget, runContinuationContextSelect, updateGoal,
  reserveRootToolCall, settleRootToolCall } from '@nessie/team-admin'
import { cleanupScope, seedRun, seedScope, startMockPipeline } from '../../test-harness/pipeline.js'
import { returnDelegationResults } from '../../src/run/delegation/return.js'
import { dispatchGoalContinuation, settleGoalTurn } from '../../src/run/outcome-jobs/goal-dispatch.js'
import { createRunContextController } from '../../src/run/execute/context-controller.js'
import { claimRunForExecution, loadRunContext, withRunExecutorFence } from '../../src/run/execute/lifecycle.js'
import { coverProviderInputComponent } from '../../src/run/execute/provenanced-provider-input.js'
import { outboxReceipts } from '../../src/run/work-receipts.js'
import { runDatabaseTest } from './support.js'
import { checkpointSearchEvidence } from '../checkpoint-search-evidence.fixture.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'unavailable-goal-pins-fixture'
process.env['OPENAI_API_KEY'] = 'unavailable-goal-pins-fixture'
process.env['NESSIE_MODEL_BASE_URL'] = 'http://127.0.0.1:9/v1'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

for (const lane of ['cloud', 'local'] as const) {
  runDatabaseTest(`Goal dispatch persists ${lane} successor context and model pins`, async (t) => {
    const pipeline = await startMockPipeline({ workers: 0 })
    const { prisma } = pipeline
    const scope = await seedScope(prisma, `goal-pins-${lane}`)
    const runIds: string[] = []
    try {
      const resources = lane === 'local' && process.env.NESSIE_NESTED_RESOURCE_EVIDENCE
        ? await import('../../test-harness/nested-resource-comparison.js') : null
      const goalPages = resources && await resources.prepareNestedPages(t, prisma, scope)
      const resumer = resources && await prisma.user.create({ data: { displayName: 'Restart requester' } })
      if (resumer) {
        await prisma.organizationMember.create({ data: { organizationId: scope.organizationId, userId: resumer.id, role: 'member' } })
        await prisma.channelMember.create({ data: { channelId: scope.channelId, userId: resumer.id } })
      }
      const restartPages = resources && resumer
        && await resources.prepareNestedPages(t, prisma, { ...scope, userId: resumer.id })
      const source = await seedRun(prisma, scope, goalPages?.assignment ?? 'Continue the exact admitted assignment.')
      runIds.push(source.runId)
      const subscription = lane === 'cloud' ? await prisma.modelSubscription.create({ data: {
        organizationId: scope.organizationId, userId: scope.userId,
        provider: 'kimi', providerAccountId: randomUUID(), credentialEpoch: 7,
      } }) : null
      await prisma.run.update({ where: { id: source.runId }, data: {
        triggerMessageId: source.messageId, goalBudgetState: initialGoalBudget(),
        contextStrategy: 'agent_managed', contextPolicyRevision: 'agent-managed:1',
        modelSubscriptionId: subscription?.id ?? null,
        outcomeModelProvider: lane === 'cloud' ? 'subscription/kimi' : 'local', outcomeModel: `pinned-${lane}`,
        modelFundingVersion: randomUUID(), modelSubscriptionEpoch: 7, modelSubscriptionModel: 'exact-model',
        modelContextWindowTokens: 32768,
        ...(lane === 'local' ? { localInferenceBindingId: randomUUID(), localInferenceBindingRevision: 4,
          localInferenceHostId: randomUUID(), localInferenceHostEpoch: 9,
          localInferenceModelDigest: 'sha256:exact-admitted-model' } : {}),
      } })
      await pipeline.enqueueRun(source.payload)
      const goal = await createConversationGoal(prisma, source.payload.actorContext, {
        sourceRunId: source.runId, spec: { schemaVersion: 1, objective: 'Complete the admitted assignment',
          criteria: [{ id: 'result', requirement: 'Supply the result', required: true }] },
      })
      await prisma.run.update({ where: { id: source.runId }, data: { status: 'completed' } })
      const before = await prisma.run.findUniqueOrThrow({ where: { id: source.runId },
        select: runContinuationContextSelect })
      const dispatch = { owner: goal.owner, revision: 1,
        cursor: 0, sourceRunId: source.runId, actorContext: source.payload.actorContext }
      const unrelated = await seedRun(prisma, scope, restartPages?.assignment ?? 'A separate assignment for the same agent.')
      runIds.push(unrelated.runId)
      assert.equal(await dispatchGoalContinuation(prisma, { ...dispatch, sourceRunId: unrelated.runId },
        pipeline.deps.humanAuthorityAdmission), null)
      assert.equal(await prisma.run.count({ where: { continuationOfRunId: source.runId } }), 0)
      if (lane === 'local') {
        await prisma.runCheckpoint.create({ data: { organizationId: scope.organizationId, runId: source.runId,
          agentId: scope.agentId, threadId: source.threadId, reason: 'wound_down', note: 'Continue the search.' } })
        const change = await checkpointSearchEvidence(prisma, { actor: source.payload.actorContext,
          userId: scope.userId, questionId: source.messageId, runId: source.runId, threadId: source.threadId,
          channelId: scope.channelId })
        await change('Changed after goal settlement')
        await assert.rejects(dispatchGoalContinuation(prisma, dispatch, pipeline.deps.humanAuthorityAdmission),
          { reason: 'invalid_resume_state' })
        assert.equal(await prisma.run.count({ where: { continuationOfRunId: source.runId } }), 0)
        assert.equal((await prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: source.runId } })).consumedByRunId,
          null)
        await change('Open until 18:00')
      }
      const successorId = await dispatchGoalContinuation(prisma, dispatch, pipeline.deps.humanAuthorityAdmission)
      assert(successorId)
      runIds.push(successorId)
      if (resources && goalPages && restartPages) {
        await resources.compareNestedPage(prisma, goalPages, successorId, '17.01')
        await pipeline.enqueueRun(unrelated.payload)
        await prisma.run.update({ where: { id: unrelated.runId }, data: { status: 'failed' } })
        const restart = await restartPages.api.restart(unrelated.runId)
        assert.equal(restart.status, 201, restart.body)
        const restarted = JSON.parse(restart.body).data.run
        assert.equal(restarted.restartOfRunId, unrelated.runId)
        runIds.push(restarted.id)
        await resources.compareNestedPage(prisma, restartPages, restarted.id, '16.01', undefined, {
          requestId: restart.requestId, status: restart.status, historicalActor: scope.userId,
        })
      }
      const root = await prisma.run.findUniqueOrThrow({
        where: { id: source.runId }, select: { triggerDeliveryId: true },
      })
      assert.ok(root.triggerDeliveryId)
      const [receipt] = await prisma.$queryRaw<Array<{ occurrence: string; origin: string; subject: string }>>`
        SELECT nested_lineage->>'deliveryId' AS occurrence, nested_lineage->>'rootDeliveryId' AS origin,
          nested_lineage->>'responsibleSubject' AS subject FROM independent_run_admission_receipts WHERE run_id = ${successorId}::uuid`
      assert.deepEqual(receipt, {
        occurrence: root.triggerDeliveryId, origin: root.triggerDeliveryId, subject: scope.userId,
      })
      const successor = await prisma.run.findUniqueOrThrow({ where: { id: successorId }, select: {
        ...runContinuationContextSelect, continuationOfRunId: true,
        goalOwnerKind: true, goalOwnerId: true, goalRevision: true,
      } })
      const { continuationOfRunId, goalOwnerKind, goalOwnerId, goalRevision, ...pins } = successor
      assert.deepEqual(pins, { ...before, outcomeJobId: goal.owner.id })
      assert.equal(continuationOfRunId, source.runId)
      assert.equal(goalOwnerKind, goal.owner.kind)
      assert.equal(goalOwnerId, goal.owner.id)
      assert.equal(goalRevision, 1)
      assert.equal(await dispatchGoalContinuation(prisma, { owner: goal.owner, revision: 1,
        cursor: 0, sourceRunId: source.runId, actorContext: source.payload.actorContext }), null)
    } finally {
      try { await cleanupScope(prisma, pipeline.pool, scope, runIds) }
      finally { await pipeline.stop() }
    }
  })
}

for (const terminal of ['completed', 'failed', 'cancelled'] as const) {
  runDatabaseTest(`Goal helper ${terminal} uses one canonical return and suppresses independent Goal successors`, async () => {
    const pipeline = await startMockPipeline({ workers: 0 })
    const { prisma } = pipeline
    const scope = await seedScope(prisma, `goal-helper-${terminal}`)
    const runIds: string[] = []
    try {
      const source = await seedRun(prisma, scope, 'Collect delegated eclipse evidence.')
      runIds.push(source.runId)
      await prisma.run.update({ where: { id: source.runId }, data: {
        triggerMessageId: source.messageId, goalBudgetState: initialGoalBudget(),
        contextStrategy: 'agent_managed', contextPolicyRevision: 'agent-managed:1',
      } })
      await pipeline.enqueueRun(source.payload)
      const goal = await createConversationGoal(prisma, source.payload.actorContext, {
        sourceRunId: source.runId, spec: { schemaVersion: 1, objective: 'Integrate delegated evidence',
          criteria: [{ id: 'result', requirement: 'Supply the integrated result', required: true }] },
      })
      const helper = await prisma.agentDelegation.create({ data: { organizationId: scope.organizationId,
        rootRunId: source.runId, parentRunId: source.runId, coordinatorAgentId: source.payload.agentId,
        targetAgentId: source.payload.agentId, requestingUserId: scope.userId, returnThreadId: source.payload.threadId,
        actorContext: source.payload.actorContext, depth: 1, kind: 'specialist', status: 'working',
        correlationKey: randomUUID(), brief: 'Find eclipse evidence.' } })
      assert.equal((await updateGoal(prisma, source.payload.actorContext, goal.owner, {
        action: 'waiting', revision: 1, suspension: { reason: 'helper', dependencyId: helper.id,
          detail: 'Await the admitted helper.' },
      }, 'model', source.runId)).state, 'waiting')
      const child = await prisma.run.create({ data: { agentId: source.payload.agentId,
        threadId: source.payload.threadId, principalUserId: scope.userId, status: 'completed',
        goalBudgetRootRunId: source.runId, delegationRootRunId: source.runId, delegationInvocationId: helper.id } })
      runIds.push(child.id)
      await prisma.agentDelegation.update({ where: { id: helper.id }, data: { targetRunId: child.id } })
      const toolCallId = randomUUID()
      await reserveRootToolCall(prisma, { rootRunId: source.runId, runId: child.id, toolCallId, child: true })
      await settleRootToolCall(prisma, { rootRunId: source.runId, runId: child.id, toolCallId,
        status: 'confirmed', activeMs: 1 })
      await prisma.run.update({ where: { id: source.runId }, data: { status: 'completed' } })
      await prisma.runCheckpoint.create({ data: {
        sources: { version: 1, links: [], investigationReceipts: [] },
        organizationId: scope.organizationId, runId: source.runId,
        agentId: source.payload.agentId, threadId: source.payload.threadId, reason: 'wound_down',
        note: 'Durable delegated work awaiting the canonical fan-in.' } })
      await settleGoalTurn(prisma, source.payload, { toolCalls: 1 })
      assert.equal(await prisma.queueJob.count({ where: { topic: 'goal.dispatch',
        payload: { path: ['sourceRunId'], equals: source.runId } } }), 0)
      const dispatch = { owner: goal.owner, revision: 1, cursor: 0, sourceRunId: source.runId,
        actorContext: source.payload.actorContext }
      assert.equal(await dispatchGoalContinuation(prisma, dispatch), null)
      assert.equal(await prisma.run.count({ where: { continuationOfRunId: source.runId } }), 0)
      const settled = await prisma.agentDelegation.update({ where: { id: helper.id }, data: {
        status: terminal, resultText: terminal === 'completed' ? 'Verified eclipse evidence.' : null,
        error: terminal === 'failed' ? 'Evidence unavailable.' : null,
      } })
      if (terminal === 'completed') {
        const change = await checkpointSearchEvidence(prisma, { actor: source.payload.actorContext,
          userId: scope.userId, questionId: source.messageId, runId: source.runId, threadId: source.threadId,
          channelId: scope.channelId })
        await change('Changed before the specialist returned')
        const deps = { humanAuthority: pipeline.deps.humanAuthorityAdmission }
        await assert.rejects(returnDelegationResults(prisma, settled, deps), { reason: 'invalid_resume_state' })
        assert.equal((await prisma.agentDelegation.findUniqueOrThrow({ where: { id: helper.id } })).deliveredAt, null)
        assert.equal(await prisma.run.count({ where: { continuationOfRunId: source.runId } }), 0)
        await change('Open until 18:00')
      }
      const [staleGoalResult] = await Promise.all([dispatchGoalContinuation(prisma, dispatch),
        returnDelegationResults(prisma, settled), returnDelegationResults(prisma, settled)])
      assert.equal(staleGoalResult, null, 'a racing stale Goal wake cannot claim the helper successor')
      await returnDelegationResults(prisma, settled)
      const successors = await prisma.run.findMany({ where: { continuationOfRunId: source.runId } })
      runIds.push(...successors.map(run => run.id))
      assert.equal(successors.length, 1)
      const successor = successors[0]!
      assert.equal(successor.goalBudgetRootRunId, source.runId)
      assert.equal(successor.goalOwnerId, goal.owner.id)
      assert.equal(successor.contextStrategy, 'agent_managed')
      assert.equal((await prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: source.runId } })).consumedByRunId,
        successor.id)
      assert.equal(await dispatchGoalContinuation(prisma, dispatch), null)
      assert.equal(await prisma.run.count({ where: { continuationOfRunId: source.runId } }), 1)
    } finally {
      try { await cleanupScope(prisma, pipeline.pool, scope, runIds) }
      finally { await pipeline.stop() }
    }
  })
}

for (const outcome of ['refused', 'replayed', 'created'] as const) runDatabaseTest(
  `goal progress follows a new Outbox receipt when the batch was ${outcome}`,
  async () => {
    const pipeline = await startMockPipeline({ workers: 0 })
    const { prisma } = pipeline
    const success = outcome !== 'refused'
    const scope = await seedScope(prisma, 'goal-' + outcome)
    const runIds: string[] = []
    try {
      const source = await seedRun(prisma, scope, 'Prepare a draft.')
      runIds.push(source.runId)
      await prisma.run.update({ where: { id: source.runId }, data: {
        triggerMessageId: source.messageId, goalBudgetState: initialGoalBudget(),
        contextStrategy: 'agent_managed', contextPolicyRevision: 'agent-managed:1',
      } })
      await pipeline.enqueueRun(source.payload)
      if (success) await withRunExecutorFence(source.runId, async () => {
        assert.equal((await claimRunForExecution(prisma, source.runId)).claimed, true)
        const context = await loadRunContext(pipeline.prisma, source.payload)
        assert(context)
        const controller = await createRunContextController(pipeline.deps, source.payload, context)
        const created = [{ id: randomUUID(), address: 'venue@example.test' }]
        controller.workLog.record('clients_message_prepare',
          outcome === 'created' ? outboxReceipts(created, []) : [], undefined)
        await controller.prepare([coverProviderInputComponent({ role: 'user', content: 'Prepare a draft.' }, 'direct_prompt')])
      })
      const goal = await createConversationGoal(prisma, source.payload.actorContext, {
        sourceRunId: source.runId, spec: { schemaVersion: 1, objective: 'Prepare an introduction',
          criteria: [{ id: 'draft', requirement: 'Save a draft for review', required: true }] },
      })
      await prisma.toolCall.create({ data: { runId: source.runId, agentId: source.payload.agentId,
        toolName: 'clients_message_prepare', inputSummary: 'Introduction', success, startedAt: new Date() } })
      if (success) await prisma.toolCall.create({ data: { runId: source.runId, agentId: source.payload.agentId,
        toolName: 'tool_catalog', inputSummary: 'Load preparation', success: true, startedAt: new Date() } })
      await prisma.run.update({ where: { id: source.runId }, data: { status: 'completed' } })
      await settleGoalTurn(prisma, source.payload, { toolCalls: success ? 2 : 1 })
      const row = await readGoalRow(prisma, goal.owner)
      assert.equal(parseGoalMetadata(row.goalMetadata)?.noProgressTurns, outcome === 'created' ? 0 : 1)
    } finally {
      try { await cleanupScope(prisma, pipeline.pool, scope, runIds) }
      finally { await pipeline.stop() }
    }
  })
