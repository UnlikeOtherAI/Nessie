import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createConversationGoal, initialGoalBudget, runContinuationContextSelect } from '@nessie/team-admin'
import { cleanupScope, seedRun, seedScope, startMockPipeline } from '../../test-harness/pipeline.js'
import { dispatchGoalContinuation } from '../../src/run/outcome-jobs/goal-dispatch.js'
import { runDatabaseTest } from './support.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'unavailable-goal-pins-fixture'
process.env['OPENAI_API_KEY'] = 'unavailable-goal-pins-fixture'
process.env['NESSIE_MODEL_BASE_URL'] = 'http://127.0.0.1:9/v1'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

for (const lane of ['cloud', 'local'] as const) {
  runDatabaseTest(`Goal dispatch persists ${lane} successor context and model pins`, async () => {
    const pipeline = await startMockPipeline({ workers: 0 })
    const { prisma } = pipeline
    const scope = await seedScope(prisma, `goal-pins-${lane}`)
    const runIds: string[] = []
    try {
      const source = await seedRun(prisma, scope, 'Continue the exact admitted assignment.')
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
      const successorId = await dispatchGoalContinuation(prisma, { owner: goal.owner, revision: 1,
        cursor: 0, sourceRunId: source.runId, actorContext: source.payload.actorContext })
      assert(successorId)
      runIds.push(successorId)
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
