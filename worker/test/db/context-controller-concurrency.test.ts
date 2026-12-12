import assert from 'node:assert/strict'
import { hashJsonValue } from '@deep/agent'
import { initialGoalBudget } from '@nessie/team-admin'
import { cleanupScope, seedRun, seedScope, startMockPipeline } from '../../test-harness/pipeline.js'
import { createRunContextController } from '../../src/run/execute/context-controller.js'
import { currentContextSourceReceipt } from '../../src/run/execute/context-source-authority.js'
import { readContextView, retainContextEvidence } from '../../src/run/execute/context-state-store.js'
import { claimRunForExecution, loadRunContext, withRunExecutorFence } from '../../src/run/execute/lifecycle.js'
import { coverProviderInputComponent as cover } from '../../src/run/execute/provenanced-provider-input.js'
import { runRootBudgetedTool } from '../../src/run/execute/root-tool-admission.js'
import { runDatabaseTest } from './support.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'unavailable-context-concurrency-fixture'
process.env['OPENAI_API_KEY'] = 'unavailable-context-concurrency-fixture'
process.env['NESSIE_MODEL_BASE_URL'] = 'http://127.0.0.1:9/v1'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

runDatabaseTest('parallel context evidence reads retain both spans and settle both root tool calls', async () => {
  const pipeline = await startMockPipeline({ workers: 0 })
  const scope = await seedScope(pipeline.prisma, 'parallel-context-evidence')
  const seeded = await seedRun(pipeline.prisma, scope, 'Keep both original sources.')
  try {
    await pipeline.prisma.run.update({ where: { id: seeded.runId }, data: {
      contextStrategy: 'agent_managed', goalBudgetState: initialGoalBudget(),
    } })
    await withRunExecutorFence(seeded.runId, async () => {
      assert.equal((await claimRunForExecution(pipeline.prisma, seeded.runId)).claimed, true)
      const context = await loadRunContext(pipeline.prisma, seeded.payload)
      assert(context)
      context.consumedSources.recordAdmittedVersion!({ kind: 'message', id: seeded.messageId, version: '1',
        hash: hashJsonValue('Keep both original sources.') })
      const controller = await createRunContextController(pipeline.deps, seeded.payload, context)
      await controller.prepare([cover({ role: 'user', content: 'Keep both original sources.' }, 'direct_prompt')])
      const receipt = currentContextSourceReceipt(context)
      const refs = await Promise.all(['first', 'second'].map(label => retainContextEvidence({
        investigations: [],
        prisma: pipeline.prisma, runId: seeded.runId, payload: { label, text: `${label} evidence` },
        sourceReceipts: [receipt],
      })))
      const results = await Promise.all(refs.map((evidenceId, index) => runRootBudgetedTool(pipeline.prisma, {
        rootRunId: seeded.runId, runId: seeded.runId, toolCallId: `parallel-evidence-${index}`, activeMs: 60000,
      }, signal => controller.execute({ action: 'evidence', evidenceId }, `parallel-evidence-${index}`, signal))))
      assert(results.every(result => result.success))
      const sourceIds = results.map(result => JSON.parse(result.output) as { sourceId: string })
        .map(result => result.sourceId)
      const stored = (await readContextView(pipeline.prisma, seeded.runId))!
      assert.equal(stored.manifest.revision, 3)
      assert(sourceIds.every(id => stored.spanSources?.some(span => span.source.id === id)))
      const budget = (await pipeline.prisma.run.findUniqueOrThrow({ where: { id: seeded.runId } }))
        .goalBudgetState as unknown as { reservations: Array<{ state: string; toolCalls: number }> }
      assert.equal(budget.reservations.filter(row => row.state === 'confirmed').length, 2)
      assert.equal(budget.reservations.reduce((sum, row) => sum + row.toolCalls, 0), 2)

      const expiredRef = await retainContextEvidence({ investigations: [], prisma: pipeline.prisma, runId: seeded.runId,
        payload: { label: 'expired', text: 'This must remain out of the view.' }, sourceReceipts: [receipt] })
      const leading = controller.execute({ action: 'inspect' }, 'queue-leading-inspect')
      const cancellation = new AbortController()
      const queued = controller.execute({ action: 'evidence', evidenceId: expiredRef },
        'expired-evidence', cancellation.signal)
      const denied = assert.rejects(queued, /aborted/)
      cancellation.abort()
      await leading
      await denied
      assert.equal((await readContextView(pipeline.prisma, seeded.runId))!.manifest.revision, 3)
      assert(!(await readContextView(pipeline.prisma, seeded.runId))!.spanSources
        ?.some(span => span.evidenceRef === expiredRef))

      const readAndEdit = await Promise.all([
        controller.execute({ action: 'inspect' }, 'parallel-inspect'),
        controller.execute({ action: 'edit', expectedRevision: stored.manifest.revision,
          blocks: [{ type: 'note', content: 'Both sources were checked.' }] }, 'parallel-edit'),
      ])
      assert.equal(JSON.parse(readAndEdit[0].output).revision, 3)
      assert.equal(JSON.parse(readAndEdit[1].output).revision, 4)
      const resumed = await createRunContextController(pipeline.deps, seeded.payload, context)
      const restored = await resumed.restore()
      assert(restored?.some(message => message.content?.includes('Both sources were checked.')))
      const final = (await readContextView(pipeline.prisma, seeded.runId))!
      assert(sourceIds.every(id => final.spanSources?.some(span => span.source.id === id)))
    })
  } finally {
    try { await cleanupScope(pipeline.prisma, pipeline.pool, scope, [seeded.runId]) }
    finally { await pipeline.stop() }
  }
})
