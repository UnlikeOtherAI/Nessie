import assert from 'node:assert/strict'
import { hashJsonValue } from '@deep/agent'
import { cleanupScope, seedRun, seedScope, startMockPipeline } from '../../test-harness/pipeline.js'
import { createIsolatedWorkerContextController } from '../../src/run/execute/isolated-worker-context.js'
import type { RunInference } from '../../src/run/execute/run-inference.js'
import { retainRunToolEvidence } from '../../src/run/execute/context-tool-evidence.js'
import { createRunContextController } from '../../src/run/execute/context-controller.js'
import { currentContextSourceReceipt } from '../../src/run/execute/context-source-authority.js'
import { readContextView, retainContextEvidence } from '../../src/run/execute/context-state-store.js'
import { claimRunForExecution, loadRunContext, withRunExecutorFence } from '../../src/run/execute/lifecycle.js'
import { coverProviderInputComponent as cover } from '../../src/run/execute/provenanced-provider-input.js'
import { runDatabaseTest } from './support.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'unavailable-controller-fixture'
process.env['OPENAI_API_KEY'] = 'unavailable-controller-fixture'
process.env['NESSIE_MODEL_BASE_URL'] = 'http://127.0.0.1:9/v1'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

runDatabaseTest('ranged archived evidence reaches its tail and supplies an exact revocable span', async () => {
  const pipeline = await startMockPipeline({ workers: 0 })
  const scope = await seedScope(pipeline.prisma, 'evidence-range')
  const seeded = await seedRun(pipeline.prisma, scope, 'Preserve this assignment.')
  const runIds = [seeded.runId]
  try {
    await pipeline.prisma.run.update({ where: { id: seeded.runId }, data: { contextStrategy: 'agent_managed' } })
    await withRunExecutorFence(seeded.runId, async () => {
      assert.equal((await claimRunForExecution(pipeline.prisma, seeded.runId)).claimed, true)
      const context = await loadRunContext(pipeline.prisma, seeded.payload)
      assert(context)
      context.consumedSources.recordAdmittedVersion!({ kind: 'message', id: seeded.messageId, version: '1',
        hash: hashJsonValue('Preserve this assignment.') })
      const controller = await createRunContextController(pipeline.deps, seeded.payload, context)
      await controller.prepare([cover({ role: 'user', content: 'Preserve this assignment.' }, 'direct_prompt')])
      const evidence = { output: 'available text '.repeat(5000) + 'TAIL Ω-009' }
      const evidenceId = await retainContextEvidence({ prisma: pipeline.prisma, runId: seeded.runId,
        payload: evidence, sourceReceipts: [currentContextSourceReceipt(context)] })
      const content = JSON.stringify(evidence)
      const head = JSON.parse((await controller.execute({ action: 'evidence', evidenceId }, 'head')).output)
      assert.equal(head.text, content.slice(0, 4000))
      assert.equal(head.nextOffset, 4000)
      const start = content.indexOf('TAIL Ω-009')
      const tail = JSON.parse((await controller.execute({ action: 'evidence', evidenceId, offset: start }, 'tail')).output)
      assert.equal(tail.nextOffset, null)
      assert(tail.text.includes('TAIL Ω-009'))
      const revision = (await readContextView(pipeline.prisma, seeded.runId))!.manifest.revision
      await controller.execute({ action: 'edit', expectedRevision: revision,
        blocks: [{ type: 'span', sourceId: head.sourceId, start, end: start + 'TAIL Ω-009'.length }] }, 'span')
      const stored = (await readContextView(pipeline.prisma, seeded.runId))!
      assert(stored.manifest.blocks.some(block => block.messages.some(message => message.content?.includes('TAIL Ω-009'))))
      const workerKey = 'inline-outer-tool'
      const inline = await createIsolatedWorkerContextController(pipeline.deps, seeded.payload, context, {
        workerKey, inference: {} as RunInference,
      })
      await inline.controller.prepare([cover({ role: 'user', content: 'Inspect the archive.' }, 'direct_prompt')])
      const child = await inline.retainResult('inner-read', { output: evidence.output, success: true, inputSummary: 'read' })
      for (let i = 0; i < 18; i += 1) await inline.retainResult(`later-${i}`,
        { output: `Later available result ${i}.`, success: true, inputSummary: 'later' })
      const workerEvidence = await inline.evidenceReceipt()
      const archive = retainRunToolEvidence(pipeline.deps, context, { executeTool: () => Promise.resolve({
        output: 'Worker completed with exact archive references.', success: true, inputSummary: 'worker', workerEvidence,
      }) })
      const parent = await archive.executeTool('delegate', {}, workerKey)
      assert(parent.evidenceRef)
      assert(!workerEvidence.refs.includes(child.evidenceRef), 'the early original is outside the compact latest hint')
      const directory = JSON.parse((await controller.execute({ action: 'evidence_directory',
        parentEvidenceId: parent.evidenceRef }, 'directory')).output)
      assert.equal(directory.refs.length, 16)
      assert(directory.nextCursor)
      const nextPage = JSON.parse((await controller.execute({ action: 'evidence_directory',
        parentEvidenceId: parent.evidenceRef, cursor: directory.nextCursor }, 'next-directory')).output)
      assert([...directory.refs, ...nextPage.refs].includes(child.evidenceRef))

      await assert.rejects(controller.execute({ action: 'evidence', evidenceId: child.evidenceRef }, 'wrong-scope'), /absent/)
      const returned = JSON.parse((await controller.execute({ action: 'evidence', evidenceId: child.evidenceRef,
        parentEvidenceId: parent.evidenceRef, offset: start }, 'returned-tail')).output)
      assert(returned.text.includes('TAIL Ω-009'))
      const wrong = await retainContextEvidence({ prisma: pipeline.prisma, runId: seeded.runId,
        payload: { toolCallId: 'different-outer-tool', workerEvidence },
        sourceReceipts: [currentContextSourceReceipt(context)] })
      await assert.rejects(controller.execute({ action: 'evidence', evidenceId: child.evidenceRef,
        parentEvidenceId: wrong }, 'wrong-call'), /another|not returned/)
      await pipeline.prisma.run.update({ where: { id: seeded.runId }, data: { goalBudgetRootRunId: seeded.runId } })
      const next = await seedRun(pipeline.prisma, scope, 'Continue the exact admitted work.')
      const peer = await seedRun(pipeline.prisma, scope, 'A separate assignment under the same technical root.')
      runIds.push(next.runId, peer.runId)
      await pipeline.prisma.run.update({ where: { id: next.runId }, data: {
        continuationOfRunId: seeded.runId, goalBudgetRootRunId: seeded.runId,
      } })
      await pipeline.prisma.run.update({ where: { id: peer.runId }, data: { goalBudgetRootRunId: seeded.runId } })
      await pipeline.enqueueRun(next.payload)
      await withRunExecutorFence(next.runId, async () => {
        assert.equal((await claimRunForExecution(pipeline.prisma, next.runId)).claimed, true)
        const continued = await loadRunContext(pipeline.prisma, next.payload)
        assert(continued)
        const successor = await createRunContextController(pipeline.deps, next.payload, continued)
        await successor.prepare([cover({ role: 'user', content: 'Continue the exact admitted work.' }, 'direct_prompt')])
        const oldTail = JSON.parse((await successor.execute({ action: 'evidence', evidenceId, offset: start },
          'inherited-original')).output)
        assert(oldTail.text.includes('TAIL Ω-009'))
        const oldDirectory = JSON.parse((await successor.execute({ action: 'evidence_directory' }, 'old-directory')).output)
        assert(oldDirectory.refs.length > 0)
        const inlineTail = JSON.parse((await successor.execute({ action: 'evidence', evidenceId: child.evidenceRef,
          parentEvidenceId: parent.evidenceRef, offset: start }, 'inherited-inline-tail')).output)
        assert(inlineTail.text.includes('TAIL Ω-009'), 'the canonical outer origin preserves inline archive expansion')
        await assert.rejects(successor.execute({ action: 'evidence', evidenceId: child.evidenceRef,
          parentEvidenceId: wrong }, 'inherited-wrong-call'), /another|not returned/)

      })
      await withRunExecutorFence(peer.runId, async () => {
        assert.equal((await claimRunForExecution(pipeline.prisma, peer.runId)).claimed, true)
        const separate = await loadRunContext(pipeline.prisma, peer.payload)
        assert(separate)
        const sibling = await createRunContextController(pipeline.deps, peer.payload, separate)
        await sibling.prepare([cover({ role: 'user', content: 'A separate assignment under the same technical root.' },
          'direct_prompt')])
        await assert.rejects(sibling.execute({ action: 'evidence', evidenceId }, 'peer-original'), /absent/)
      })
      await pipeline.prisma.message.update({ where: { id: seeded.messageId }, data: { deletedAt: new Date() } })
      await assert.rejects(controller.execute({ action: 'evidence', evidenceId, offset: start }, 'revoked'), /revoked/)
    })
  } finally {
    try { await cleanupScope(pipeline.prisma, pipeline.pool, scope, runIds) }
    finally { await pipeline.stop() }
  }
})
