import assert from 'node:assert/strict'
import type { ProviderMessage } from '@nessie/runtime'
import { cleanupScope, seedRun, seedScope, startMockPipeline } from '../../test-harness/pipeline.js'
import { createRunContextController } from '../../src/run/execute/context-controller.js'
import { readContextView } from '../../src/run/execute/context-state-store.js'
import { claimRunForExecution, loadRunContext, withRunExecutorFence } from '../../src/run/execute/lifecycle.js'
import { buildModelPrompt } from '../../src/run/execute/prompt.js'
import { coverProviderInputComponent as cover } from '../../src/run/execute/provenanced-provider-input.js'
import { runDatabaseTest } from './support.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'unavailable-order-fixture'
process.env['OPENAI_API_KEY'] = 'unavailable-order-fixture'
process.env['NESSIE_MODEL_BASE_URL'] = 'http://127.0.0.1:9/v1'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

const contentIndex = (messages: ProviderMessage[], content: string): number =>
  messages.findIndex(message => message.content === content)
const plain = (messages: ProviderMessage[]): ProviderMessage[] =>
  JSON.parse(JSON.stringify(messages)) as ProviderMessage[]

for (const strategy of ['standard', 'agent_managed'] as const) {
  runDatabaseTest(`${strategy}: current request follows history through admission, maintenance and recovery`, async () => {
    const pipeline = await startMockPipeline({ workers: 0 })
    const { prisma } = pipeline
    const scope = await seedScope(prisma, `request-order-${strategy}`)
    const current = 'Teď odpověz CURRENT_Ω, pls. No tools.'
    const amendment = 'Actually, use AMENDED_Ω.'
    const secondAmendment = 'Keep checksum 42:Č in the final answer.'
    const seeded = await seedRun(prisma, scope, current)
    await prisma.run.update({ where: { id: seeded.runId }, data: { triggerMessageId: seeded.messageId,
      contextStrategy: strategy, contextPolicyRevision: strategy === 'standard' ? 'standard:1' : 'agent-managed:1' } })
    await pipeline.enqueueRun(seeded.payload)
    try {
      await withRunExecutorFence(seeded.runId, async () => {
        assert.equal((await claimRunForExecution(prisma, seeded.runId)).claimed, true)
        const context = await loadRunContext(prisma, seeded.payload)
        assert(context)
        let controller = await createRunContextController(pipeline.deps, seeded.payload, context)
        const input = buildModelPrompt([
          { role: 'user', content: 'Reply with PREVIOUS_Ω.' },
          { role: 'assistant', content: 'The previous run failed.', applicationNotice: true },
          { role: 'user', content: 'OLD_HISTORY '.repeat(2400) },
          { role: 'assistant', content: 'OLD_REPLY '.repeat(2400) },
          { role: 'user', content: current },
        ], context, current, null, { now: new Date('2026-10-08T03:00:00Z') })
        let messages = await controller.prepare(input)
        assert.deepEqual(plain(messages), plain(input), 'retention cannot reorder the provider prompt')
        assert.deepEqual(plain(await context.admitProviderContext!(messages)), plain(messages),
          'the final provider admission retains the same request order')
        assert.equal(messages.at(-1)?.content, current, 'the newest request closes initial inference input')
        assert(contentIndex(messages, 'Reply with PREVIOUS_Ω.') < contentIndex(messages, current))
        const first = (await readContextView(prisma, seeded.runId))!
        assert.equal(first.manifest.blocks.at(-1)?.kind, 'request')
        assert.equal(first.manifest.blocks.at(-1)?.retention, 'protected')

        const progress = 'I am working on the current request.'
        messages.push(cover({ role: 'assistant', content: progress }, 'assistant_output'),
          cover({ role: 'user', content: amendment }, 'steering_message'),
          cover({ role: 'assistant', content: 'INTERMEDIATE_WORK '.repeat(1600) }, 'assistant_output'),
          cover({ role: 'user', content: secondAmendment }, 'steering_message'),
          cover({ role: 'assistant', content: 'LATEST_WORK '.repeat(1600) }, 'assistant_output'))
        messages = await controller.prepare(messages)
        const before = (await readContextView(prisma, seeded.runId))!
        const progressBlock = before.manifest.blocks.find(block => block.messages[0]?.content === progress)!
        const protectedBefore = before.manifest.blocks.filter(block => block.retention === 'protected')

        // This re-creates the controller from the JSONB-backed view, as takeover does.
        controller = await createRunContextController(pipeline.deps, seeded.payload, context)
        assert.deepEqual(plain(await controller.restore() ?? []), plain(messages))
        const target = protectedBefore.flatMap(block => block.messages)
          .reduce((sum, message) => sum + Math.ceil((message.content?.length ?? 0) / 4) + 4, 0) + 1800
        messages = await controller.maintain(messages, target,
          async () => 'Retained working facts from the exact preceding span.',
          async proposal => {
            assert(contentIndex(proposal, current) < contentIndex(proposal, amendment))
            assert(contentIndex(proposal, amendment) < contentIndex(proposal, secondAmendment))
            return JSON.stringify({ expectedRevision: (await readContextView(prisma, seeded.runId))!.manifest.revision,
              blocks: [{ type: 'note', content: 'Current derived state.' }, { type: 'retain', id: progressBlock.id }] })
          })
        assert(contentIndex(messages, current) < contentIndex(messages, amendment))
        assert(contentIndex(messages, amendment) < contentIndex(messages, secondAmendment))
        if (strategy === 'agent_managed') {
          assert(contentIndex(messages, current) < contentIndex(messages, progress))
          assert(contentIndex(messages, progress) < contentIndex(messages, amendment))
          assert(messages.at(-1)?.content?.includes('Current derived state.'))
        }
        assert.deepEqual((await readContextView(prisma, seeded.runId))!.manifest.blocks
          .filter(block => block.retention === 'protected'), protectedBefore,
        'maintenance preserves the exact protected bytes, provenance and order')
        controller = await createRunContextController(pipeline.deps, seeded.payload, context)
        const restored = await controller.restore()
        assert.deepEqual(plain(restored ?? []), plain(messages))
        assert.deepEqual(plain(await context.admitProviderContext!(messages)), plain(messages))
        assert.deepEqual(plain(await controller.captureTerminal(restored ?? [])), plain(messages))
      })
    } finally {
      try { await cleanupScope(prisma, pipeline.pool, scope, [seeded.runId]) }
      finally { await pipeline.stop() }
    }
  })
}
