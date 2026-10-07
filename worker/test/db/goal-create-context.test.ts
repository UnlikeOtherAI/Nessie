import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { initialGoalBudget, loadGoalAssignment } from '@nessie/team-admin'
import { cleanupScope, seedRun, seedScope, startMockPipeline } from '../../test-harness/pipeline.js'
import { createRunContextController } from '../../src/run/execute/context-controller.js'
import { createBuiltinToolExecutor } from '../../src/run/execute/builtin-runtime-context.js'
import { readContextView } from '../../src/run/execute/context-state-store.js'
import { claimRunForExecution, loadRunContext, withRunExecutorFence } from '../../src/run/execute/lifecycle.js'
import { coverProviderInputComponent as cover } from '../../src/run/execute/provenanced-provider-input.js'
import { runDatabaseTest } from './support.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'unavailable-controller-fixture'
process.env['OPENAI_API_KEY'] = 'unavailable-controller-fixture'
process.env['NESSIE_MODEL_BASE_URL'] = 'http://127.0.0.1:9/v1'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

runDatabaseTest('create_goal binds the live controller before its next model boundary, including idempotent replay', async () => {
  const pipeline = await startMockPipeline({ workers: 0 })
  const { prisma } = pipeline
  const scope = await seedScope(prisma, 'goal-create-context')
  const original = await seedRun(prisma, scope, '  Make this explicit task a Goal Ω-009.\nKeep my exact wording.  ')
  const spec = { schemaVersion: 1 as const, objective: 'Explain eclipses',
    criteria: [{ id: 'answer', requirement: 'Explain eclipses.', required: true }] }
  try {
    original.payload.interactive = true
    await prisma.run.update({ where: { id: original.runId }, data: {
      triggerMessageId: original.messageId, goalBudgetState: initialGoalBudget(),
      goalBudgetRootRunId: original.runId,
    } })
    await pipeline.enqueueRun(original.payload)
    await withRunExecutorFence(original.runId, async () => {
      assert.equal((await claimRunForExecution(prisma, original.runId)).claimed, true)
      const context = await loadRunContext(prisma, original.payload)
      assert(context)
      const controller = await createRunContextController(pipeline.deps, original.payload, context)
      let messages = await controller.prepare([
        cover({ role: 'system', content: 'Follow the admitted task.' }, 'prompt_system'),
        cover({ role: 'user', content: 'Admitted source instructions.' }, 'direct_prompt'),
      ])
      const executor = createBuiltinToolExecutor({ deps: pipeline.deps, payload: original.payload, context,
        resolvedBuiltinToolIds: new Set(['create_goal']) })
      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (attempt === 1) Object.assign(context.run, { goalOwnerKind: null, goalOwnerId: null,
          goalRevision: null, outcomeJobId: null })
        const created = await executor.execute('create_goal', { spec }, original.payload.actorContext, randomUUID())
        assert.equal(created.success, true, created.output)
        const view = JSON.parse(created.output)
        assert.equal(context.run.goalOwnerKind, view.owner.kind)
        assert.equal(context.run.goalOwnerId, view.owner.id)
        assert.equal(context.run.goalRevision, view.revision)
        assert.equal(context.run.goalBudgetRootRunId, original.runId)
        const assignment = await loadGoalAssignment(prisma, original.payload.actorContext, view.owner, view.revision)
        const next = await controller.prepare(messages)
        messages = next
        assert(next.some(message => message.content === assignment.admittedBlocks[0]!.bytes))
        const stored = await readContextView(prisma, original.runId)
        assert(stored?.manifest.blocks.some(block => block.retention === 'protected'
          && block.messages.some(message => message.content === assignment.admittedBlocks[0]!.bytes)))
      }
      assert.equal(await prisma.outcomeJob.count({ where: { rootRunId: original.runId } }), 1)
    })
  } finally {
    try { await cleanupScope(prisma, pipeline.pool, scope, [original.runId]) }
    finally { await pipeline.stop() }
  }
})
