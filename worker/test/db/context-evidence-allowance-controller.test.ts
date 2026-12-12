import assert from 'node:assert/strict'
import { hashJsonValue } from '@deep/agent'
import type { ProviderMessage } from '@nessie/runtime'
import { cleanupScope, seedRun, seedScope, startMockPipeline } from '../../test-harness/pipeline.js'
import { createRunContextController } from '../../src/run/execute/context-controller.js'
import { ContextEvidenceRetiredError, isExpandableSpan } from '../../src/run/execute/context-evidence-retirement.js'
import { readContextView } from '../../src/run/execute/context-state-store.js'
import { retainRunToolEvidence } from '../../src/run/execute/context-tool-evidence.js'
import { claimRunForExecution, loadRunContext, withRunExecutorFence } from '../../src/run/execute/lifecycle.js'
import { coverProviderInputComponent as cover } from '../../src/run/execute/provenanced-provider-input.js'
import { appendClosedToolExchange } from '../../src/run/loop-working-context.js'
import { runDatabaseTest } from './support.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'unavailable-evidence-allowance-fixture'
process.env['OPENAI_API_KEY'] = 'unavailable-evidence-allowance-fixture'
process.env['NESSIE_MODEL_BASE_URL'] = 'http://127.0.0.1:9/v1'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

// The real path of production run 9a71d4bf: tool results archived through the
// tool-evidence wrapper, closed into the transcript, admitted by the context
// controller and compacted by Standard maintenance — until the archive passes
// its allowance (scaled down here; production is MAX_RUN_EVIDENCE_BYTES). Both
// the tool originals and the archives of evicted groups must become retirable.
const ALLOWANCE = 800_000
const ROUNDS = 60
const RESULT_CHARS = 20_000

runDatabaseTest('a controller-driven run compacts, passes its evidence allowance and keeps working', async () => {
  const pipeline = await startMockPipeline({ workers: 0 })
  const scope = await seedScope(pipeline.prisma, 'evidence-allowance-controller')
  const prompt = 'Research each prospect in turn.'
  const seeded = await seedRun(pipeline.prisma, scope, prompt)
  const prisma = pipeline.prisma
  const deps = { ...pipeline.deps, contextEvidenceAllowanceBytes: ALLOWANCE }
  try {
    await withRunExecutorFence(seeded.runId, async () => {
      assert.equal((await claimRunForExecution(prisma, seeded.runId)).claimed, true)
      const context = await loadRunContext(prisma, seeded.payload)
      assert(context)
      context.consumedSources.recordAdmittedVersion!({ kind: 'message', id: seeded.messageId, version: '1',
        hash: hashJsonValue(prompt) })
      const controller = await createRunContextController(deps, seeded.payload, context)
      const tools = retainRunToolEvidence(deps, context, { executeTool: async (_name, args) => ({
        success: true, inputSummary: String(args['url']),
        output: `prospect ${String(args['url'])}: `.padEnd(RESULT_CHARS, 'x') }) })
      let messages: ProviderMessage[] = await controller.prepare([cover({ role: 'user', content: prompt },
        'direct_prompt')])
      const toolRefs: string[] = []
      const round = async (index: number) => {
        const callId = `fetch-${index}`
        const result = await tools.executeTool('web_fetch', { url: `https://example.com/${index}` }, callId)
        toolRefs.push(result.evidenceRef!)
        return { callId, result }
      }
      const close = async ({ callId, result }: Awaited<ReturnType<typeof round>>, index: number) => {
        messages.push(cover({ role: 'assistant', content: '', toolCalls: [{ toolCallId: callId,
          toolName: 'web_fetch', arguments: { url: `https://example.com/${index}` } }] }, 'assistant_output'))
        appendClosedToolExchange(messages, [{ ...result, toolCallId: callId }], { toolCallReceipts: false })
        messages = await controller.prepare(messages)
        if (index % 4 === 3) {
          messages = await controller.maintain(messages, 12_000, async () => 'Earlier prospects were checked.',
            async () => assert.fail('Standard maintenance proposes no edit'))
        }
        // Time passes between tool calls; everything archived so far is old enough to retire.
        await prisma.$executeRaw`UPDATE run_context_evidence SET created_at = created_at - interval '1 hour'
          WHERE run_id = ${seeded.runId}::uuid`
      }
      for (let index = 0; index < ROUNDS; index += 1) await close(await round(index), index)

      const rows = await prisma.runContextEvidence.findMany({ where: { runId: seeded.runId },
        select: { id: true, retiredAt: true, bytes: true, metadataBytes: true } })
      assert(rows.filter(row => !row.retiredAt).reduce((sum, row) => sum + row.bytes + row.metadataBytes, 0)
        <= ALLOWANCE, 'what is retained fits the allowance')
      const retired = new Set(rows.filter(row => row.retiredAt).map(row => row.id))
      assert(retired.size > ROUNDS / 2, 'a run that archived several allowances retired many originals')
      const view = (await readContextView(prisma, seeded.runId))!
      // Evicted groups' archives were retired, not kept alive by their leftover spans.
      const evictedArchives = (view.spanSources ?? []).filter(span => span.source.id.startsWith('block:')
        && !isExpandableSpan(view.manifest.blocks, span)).map(span => span.evidenceRef)
      assert(evictedArchives.length > 20, 'compaction evicted groups from the live view')
      assert(evictedArchives.some(id => retired.has(id)), 'an evicted group archive was retired')
      // The live view can still expand every group it holds.
      for (const block of view.manifest.blocks) {
        if (block.evidenceRef) assert(!retired.has(block.evidenceRef), `live block ${block.id} keeps its archive`)
      }

      // The latest tool result is still usable in full.
      const latest = await controller.execute({ action: 'evidence', evidenceId: toolRefs.at(-1)! }, 'read-latest')
      assert(latest.success)
      assert.match(JSON.parse(latest.output).text as string, new RegExp(`example\\.com/${ROUNDS - 1}`))
      // A retired original answers plainly instead of ending the run.
      assert(retired.has(toolRefs[0]!))
      const answer = await controller.execute({ action: 'evidence', evidenceId: toolRefs[0]! }, 'read-first')
        .catch((error: unknown) => error)
      assert(answer instanceof ContextEvidenceRetiredError)
      assert.match(answer.message, /no longer kept/)

      // Disclosure: retiring more leaves the view and every row's receipts as they were.
      const snapshot = async () => ({
        view: (await prisma.run.findUniqueOrThrow({ where: { id: seeded.runId } })).contextView,
        sources: await prisma.runContextEvidence.findMany({ where: { id: { in: rows.map(row => row.id) } },
          orderBy: { id: 'asc' }, select: { id: true, sources: true, contentHash: true } }),
      })
      const before = await snapshot()
      const retiredBefore = retired.size
      await round(ROUNDS)
      const retiredAfter = await prisma.runContextEvidence.count({ where: { runId: seeded.runId,
        retiredAt: { not: null } } })
      assert(retiredAfter > retiredBefore, 'the extra result retired more originals')
      assert.deepEqual(await snapshot(), before)
    })
  } finally {
    try { await cleanupScope(prisma, pipeline.pool, scope, [seeded.runId]) }
    finally { await pipeline.stop() }
  }
})
