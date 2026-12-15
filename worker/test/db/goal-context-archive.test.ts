import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import assert from 'node:assert/strict'
import { createConversationGoal, initialGoalBudget, loadGoalAssignment, updateGoal } from '@nessie/team-admin'
import { cleanupScope, seedRun, seedScope, startMockPipeline } from '../../test-harness/pipeline.js'
import { createRunContextController } from '../../src/run/execute/context-controller.js'
import { contextSourceReceiptHash } from '../../src/run/execute/context-source-receipt.js'
import { authorizeContextSources } from '../../src/run/execute/context-source-authority.js'
import { receiptsForContextBlocks } from '../../src/run/execute/context-source-dependencies.js'
import { readContextView, type ContextSourceReceipt } from '../../src/run/execute/context-state-store.js'
import { claimRunForExecution, loadRunContext, withRunExecutorFence } from '../../src/run/execute/lifecycle.js'
import { coverProviderInputComponent as cover } from '../../src/run/execute/provenanced-provider-input.js'
import { runDatabaseTest } from './support.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'unavailable-controller-fixture'
process.env['OPENAI_API_KEY'] = 'unavailable-controller-fixture'
process.env['NESSIE_MODEL_BASE_URL'] = 'http://127.0.0.1:9/v1'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

runDatabaseTest('Goal intermediates remain exact revocable archives outside the current provider projection', async () => {
  const pipeline = await startMockPipeline({ workers: 0 })
  const { prisma } = pipeline
  pipeline.deps.humanAuthorityAdmission = createUoaHumanAdmission(prisma)
  const scope = await seedScope(prisma, 'goal-context-archive')
  const original = await seedRun(prisma, scope, 'Original task Ω-009. Preserve this wording.')
  const runIds = [original.runId]
  const spec = { schemaVersion: 1 as const, objective: 'Explain eclipses',
    criteria: [{ id: 'answer', requirement: 'Explain eclipses.', required: true }] }
  const admit = async (seeded: Awaited<ReturnType<typeof seedRun>>) => withRunExecutorFence(seeded.runId, async () => {
    assert.equal((await claimRunForExecution(prisma, seeded.runId)).claimed, true)
    const prepared = await prepareActorHumanAuthority(pipeline.deps.humanAuthorityAdmission!,
      seeded.payload.actorContext)
    assert.ok(prepared.actorContext)
    seeded.payload.actorContext = prepared.actorContext
    const context = await loadRunContext(prisma, seeded.payload)
    assert(context)
    const controller = await createRunContextController(pipeline.deps, seeded.payload, context)
    const instructionReceipt: ContextSourceReceipt = { source: { id: 'shared-instruction-receipt-id',
      version: '1', hash: '' }, versions: [], privateSources: [], sharedScopes: [],
    basis: seeded.runId === original.runId ? [{ scopeType: 'project', scopeId: scope.projectId }]
      : [{ scopeType: 'channel', scopeId: scope.channelId }] }
    instructionReceipt.source.hash = contextSourceReceiptHash(instructionReceipt)
    await controller.prepare([cover({ role: 'system', content: 'Follow the admitted task.' }, 'prompt_system',
      [instructionReceipt]),
      cover({ role: 'user', content: 'Admitted source instructions.' }, 'direct_prompt')])
  })
  try {
    await prisma.run.update({ where: { id: original.runId }, data: {
      triggerMessageId: original.messageId, goalBudgetState: initialGoalBudget(),
    } })
    await pipeline.enqueueRun(original.payload)
    await admit(original)
    const goal = await createConversationGoal(prisma, original.payload.actorContext, {
      sourceRunId: original.runId, spec,
    })
    const intermediate = await seedRun(prisma, scope, 'Intermediate wording Č-002.')
    const current = await seedRun(prisma, scope, 'Current wording Č-003, including eclipse safety.')
    runIds.push(intermediate.runId, current.runId)
    for (const source of [intermediate, current]) {
      await prisma.run.update({ where: { id: source.runId }, data: { threadId: original.threadId,
        triggerMessageId: source.messageId } })
      await prisma.message.update({ where: { id: source.messageId }, data: { threadId: original.threadId } })
      source.payload.threadId = original.threadId
      source.payload.actorContext.actionContext.threadId = original.threadId
      await admit(source)
    }
    await updateGoal(prisma, original.payload.actorContext, goal.owner, { revision: 1,
      action: 'amend', sourceRunId: intermediate.runId, spec: { ...spec, objective: 'Explain frequencies' } })
    await updateGoal(prisma, original.payload.actorContext, goal.owner, { revision: 2,
      action: 'amend', sourceRunId: current.runId, spec: { ...spec, objective: 'Explain safe viewing' } })
    const assignment = await loadGoalAssignment(prisma, original.payload.actorContext, goal.owner, 3)
    assert.deepEqual(assignment.admittedBlocks.map(block => block.revision), [1, 3])
    const next = await seedRun(prisma, scope, 'Continue the current Goal.')
    runIds.push(next.runId)
    await prisma.run.update({ where: { id: next.runId }, data: { threadId: original.threadId,
      continuationOfRunId: original.runId, goalBudgetRootRunId: original.runId,
      goalOwnerKind: goal.owner.kind, goalOwnerId: goal.owner.id, goalRevision: 3 } })
    next.payload.threadId = original.threadId
    next.payload.actorContext.actionContext.threadId = original.threadId
    const originalView = await readContextView(prisma, original.runId)
    await withRunExecutorFence(next.runId, async () => {
      assert.equal((await claimRunForExecution(prisma, next.runId)).claimed, true)
      const prepared = await prepareActorHumanAuthority(pipeline.deps.humanAuthorityAdmission!,
        next.payload.actorContext)
      assert.ok(prepared.actorContext)
      next.payload.actorContext = prepared.actorContext
      const context = await loadRunContext(prisma, next.payload)
      assert(context)
      const controller = await createRunContextController(pipeline.deps, next.payload, context)
      const messages = await controller.prepare([
        cover({ role: 'system', content: 'Follow the admitted task.' }, 'prompt_system'),
        cover({ role: 'user', content: 'Continue the current Goal.' }, 'direct_prompt'),
      ])
      assert(messages.some(message => message.content === assignment.admittedBlocks[0]!.bytes))
      assert(messages.some(message => message.content === assignment.admittedBlocks[1]!.bytes))
      const active = (await readContextView(prisma, next.runId))!
      assert.equal(active.sourceReceipts.filter(receipt => receipt.source.id === 'shared-instruction-receipt-id')
        .length, 2, 'frozen instruction sources preserve different immutable receipts sharing an ID')
      for (const block of active.manifest.blocks.filter(item => item.id.startsWith('assignment:'))) {
        assert.equal(block.sources.length, 1)
        const receipt = active.sourceReceipts.find(item => item.source.id === block.sources[0]!.id)
        assert(receipt?.goalRevision, 'assignment dependencies exclude unrelated agent instruction receipts')
      }
      assert(!messages.some(message => message.content?.includes('Intermediate wording Č-002.')))
      assert.deepEqual(await readContextView(prisma, original.runId), originalView,
        'a new physical projection never rewrites the original protected manifest')
      const rows = await prisma.runContextEvidence.findMany({ where: { runId: next.runId, contextKey: 'root' } })
      const row = rows.find(item => (item.sources as { receipts: Array<{ goalRevision?: { revision: number } }> })
        .receipts.some(receipt => receipt.goalRevision?.revision === 2))
      assert(row)
      const recovered = JSON.parse((await controller.execute({ action: 'evidence', evidenceId: row.id }, 'archive')).output)
      assert.equal(JSON.parse(recovered.text).bytes, assignment.archivedBlocks[0]!.bytes)
      await prisma.message.update({ where: { id: intermediate.messageId }, data: { deletedAt: new Date() } })
      await assert.rejects(controller.execute({ action: 'evidence', evidenceId: row.id }, 'revoked'), /unavailable|revoked/)
      const repeated = await controller.prepare(messages)
      assert.deepEqual(repeated, messages, 'the longer admitted projection is not re-admitted as new input')
      assert.deepEqual((await readContextView(prisma, next.runId))!.manifest.blocks, active.manifest.blocks,
        'a matching shorter raw-prompt prefix cannot duplicate inherited or Goal blocks')
      assert.deepEqual((await loadGoalAssignment(prisma, original.payload.actorContext, goal.owner, 3))
        .admittedBlocks.map(block => block.revision), [1, 3])
      const fourth = await seedRun(prisma, scope, 'A human changes the current specification again.')
      runIds.push(fourth.runId)
      await prisma.run.update({ where: { id: fourth.runId }, data: {
        threadId: original.threadId, triggerMessageId: fourth.messageId } })
      await prisma.message.update({ where: { id: fourth.messageId }, data: { threadId: original.threadId } })
      fourth.payload.threadId = original.threadId
      fourth.payload.actorContext.actionContext.threadId = original.threadId
      await admit(fourth)
      const protectedBefore = (await readContextView(prisma, next.runId))!.manifest.blocks
        .filter(block => block.retention === 'protected')
      await updateGoal(prisma, original.payload.actorContext, goal.owner, { revision: 3,
        action: 'amend', sourceRunId: fourth.runId, spec: { ...spec, objective: 'A newly scoped task' } })
      await assert.rejects(controller.prepare(messages), /revision changed/)
      const captured = await controller.captureTerminal([...messages,
        cover({ role: 'assistant', content: 'Meaningful work from the previous admitted specification.' },
          'assistant_output')])
      const closed = (await readContextView(prisma, next.runId))!
      assert.equal(closed.goalRevision, 3)
      assert.deepEqual(closed.manifest.blocks.filter(block => block.retention === 'protected'), protectedBefore)
      assert(captured.some(message => message.content === 'Meaningful work from the previous admitted specification.'))
      assert(!captured.some(message => message.content?.includes('A newly scoped task')))
      await assert.rejects(context.admitProviderContext!(captured), /revision changed/)
      const derived = closed.manifest.blocks.find(block => block.messages.some(message =>
        message.content === 'Meaningful work from the previous admitted specification.'))
      assert(derived)
      const dependencies = receiptsForContextBlocks(closed, [derived])
      assert(dependencies.some(receipt => receipt.goalRevision?.revision === 3),
        'derived work retains its exact specification even if a later projection omits that protected revision')
      await authorizeContextSources(pipeline.deps, next.payload, context, dependencies)
      await prisma.message.update({ where: { id: current.messageId }, data: { deletedAt: new Date() } })
      await assert.rejects(authorizeContextSources(pipeline.deps, next.payload, context, dependencies),
        /unavailable|revoked/)

    })
  } finally {
    try { await cleanupScope(prisma, pipeline.pool, scope, runIds) }
    finally { await pipeline.stop() }
  }
})
