import assert from 'node:assert/strict'
import { before, describe, test } from 'node:test'
import { hashJsonValue } from '@deep/agent'
import { ToolCatalog, type ProviderMessage, type ToolSchemaDescriptor } from '@nessie/runtime'
import { cleanupScope, seedRun, seedScope, startMockPipeline } from '../../test-harness/pipeline.js'
import { runAgenticLoop } from '../../src/run/agentic-loop.js'
import { budget, noopCallbacks } from '../../src/run/agentic-loop.fixture.js'
import { estimateToolSchemaTokens } from '../../src/run/context-management.js'
import { buildContextPlan } from '../../src/run/context-window.js'
import { runCatalogAction } from '../../src/run/execute/catalog-tool-call.js'
import { createRunContextController } from '../../src/run/execute/context-controller.js'
import { readContextView } from '../../src/run/execute/context-state-store.js'
import { retainRunToolEvidence } from '../../src/run/execute/context-tool-evidence.js'
import { contextViewDescriptor } from '../../src/run/execute/context-view-tool.js'
import { claimRunForExecution, loadRunContext, withRunExecutorFence } from '../../src/run/execute/lifecycle.js'
import { coverProviderInputComponent as cover } from '../../src/run/execute/provenanced-provider-input.js'
import type { ExecuteToolFn } from '../../src/run/tool-batch.js'
import { outboxReceipts } from '../../src/run/work-receipts.js'
import { address, page, salesDirector, stuckAgent, VENUES, type ReplayCounters } from './compaction-replay.fixture.js'

// The database cases skip, like every database suite, when DATABASE_URL is unset.
const databaseSuite = process.env.DATABASE_URL ? describe : describe.skip

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'unavailable-compaction-replay-fixture'
process.env['OPENAI_API_KEY'] = 'unavailable-compaction-replay-fixture'
process.env['NESSIE_MODEL_BASE_URL'] = 'http://127.0.0.1:9/v1'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

const tool = (toolName: string): ToolSchemaDescriptor => ({ toolName, description: `${toolName} fixture`,
  inputSchema: { type: 'object', properties: {} } })
const TOOLS = [tool('tool_catalog'), tool('web_fetch'), tool('clients_message_prepare'), contextViewDescriptor(false)]
const catalogOperation = (toolName: string) => ({ capabilityId: 'web', capabilityLabel: 'Web',
  capabilityBrief: 'Read public pages.', summary: `${toolName} fixture`, descriptor: tool(toolName) })

/** One run of the loop with the real controller, evidence wrapper and work log over Postgres. */
const replay = async (label: string, agent: (counters: ReplayCounters) => (messages: ProviderMessage[]) =>
  Promise<import('@nessie/runtime').InferenceResult>, allowanceBytes?: number) => {
  const pipeline = await startMockPipeline({ workers: 0 })
  const scope = await seedScope(pipeline.prisma, label)
  const request = 'Write the first sales email to each of these 30 venues and save each to the Outbox.'
  const seeded = await seedRun(pipeline.prisma, scope, request)
  const prisma = pipeline.prisma
  const deps = { ...pipeline.deps, ...(allowanceBytes ? { contextEvidenceAllowanceBytes: allowanceBytes } : {}) }
  const counters: ReplayCounters = { catalogSearches: 0, fetchesInSaveTurn: 0, requests: [], epochs: [] }
  const network = new Map<string, number>()
  const outbox: Array<{ address: string; findings: unknown[] }> = []
  let condensations = 0
  try {
    return await withRunExecutorFence(seeded.runId, async () => {
      assert.equal((await claimRunForExecution(prisma, seeded.runId)).claimed, true)
      const context = await loadRunContext(prisma, seeded.payload)
      assert(context)
      context.consumedSources.recordAdmittedVersion!({ kind: 'message', id: seeded.messageId, version: '1',
        hash: hashJsonValue(request) })
      const controller = await createRunContextController(deps, seeded.payload, context)
      const catalog = new ToolCatalog([catalogOperation('web_fetch'), catalogOperation('clients_message_prepare')])
      const missListed = { value: false }
      const dispatch: ExecuteToolFn = async (name, args, callId) => {
        if (name === 'web_fetch') {
          // Time passes between pages: everything archived so far is old enough to retire.
          await prisma.$executeRaw`UPDATE run_context_evidence SET created_at = created_at - interval '1 hour'
            WHERE run_id = ${seeded.runId}::uuid AND created_at > now() - interval '1 hour'`
          const target = String(args['url']).split('#')[0]!
          network.set(target, (network.get(target) ?? 0) + 1)
          return { success: true, inputSummary: target, output: page(Number(target.match(/venue-(\d+)/)![1])) }
        }
        if (name === 'tool_catalog') {
          return runCatalogAction({ prisma, context, catalog, mcpEntries: [], catalogGuideSourceUserId: undefined,
            args, missListed })
        }
        if (name === 'context_view') return { inputSummary: 'context_view', ...await controller.execute(args, callId) }
        const messages = args['messages'] as Array<{ to: { address: string }; findings: unknown[] }>
        const created = messages.map((message, index) => ({ id: `${callId}-${index}`, address: message.to.address }))
        outbox.push(...messages.map(message => ({ address: message.to.address, findings: message.findings })))
        return { success: true, inputSummary: 'prepare', workReceipts: outboxReceipts(created, []),
          output: JSON.stringify({ added: created.length, items: created }) }
      }
      const tools = retainRunToolEvidence(deps, context, { executeTool: dispatch }, controller.workLog)
      const model = agent(counters)
      const result = await runAgenticLoop({
        budget: budget({}), callbacks: noopCallbacks(),
        contextController: { prepare: controller.prepare, captureTerminal: controller.captureTerminal,
          workLog: controller.workLog, maintain: (messages, targetTokens) => {
            condensations += 1
            return controller.maintain(messages, targetTokens, async () => 'Earlier venue research happened.',
              async () => assert.fail('Standard maintenance proposes no edit'))
          } },
        contextPlan: buildContextPlan({ model: 'custom-128k', contextWindowTokens: 128_000,
          toolSchemaTokens: estimateToolSchemaTokens(TOOLS) }),
        executeTool: tools.executeTool,
        initialMessages: [cover({ role: 'system', content: 'You are the Sales Director.' }, 'prompt_system'),
          cover({ role: 'user', content: request }, 'direct_prompt')],
        reviewDiscovery: async () => ({ decision: 'redirect', reason: 'The same five pages again.',
          nextStep: 'Write the first email.' }),
        runInference: async (messages) => {
          counters.epochs.push(condensations)
          return model(messages)
        },
        tools: TOOLS,
      })
      const retired = await prisma.runContextEvidence.count({ where: { runId: seeded.runId, retiredAt: { not: null } } })
      return { result, counters, network, outbox, condensations, retired,
        view: (await readContextView(prisma, seeded.runId))! }
    })
  } finally {
    try { await cleanupScope(prisma, pipeline.pool, scope, [seeded.runId]) }
    finally { await pipeline.stop() }
  }
}

/**
 * The system prompt and the request lead every request, and between two
 * condensations a request only ever extends the one before it: the cached
 * prefix is never rewritten, the work log included.
 */
const assertAppendOnlyBetweenCondensations = (counters: ReplayCounters) => {
  const key = (message: ProviderMessage | undefined) => message ? `${message.role}:${message.content ?? ''}` : null
  const head = counters.requests[0]!.slice(0, 2).map(key)
  for (const [index, request] of counters.requests.entries()) {
    assert.deepEqual(request.slice(0, 2).map(key), head, `request ${index} keeps the system prompt and the request`)
    const previous = counters.requests[index - 1]
    if (!previous || counters.epochs[index] !== counters.epochs[index - 1]) continue
    assert.ok(previous.every((message, position) => key(message) === key(request[position])),
      `request ${index} rewrote its prefix without a condensation`)
  }
}

type Replay = Awaited<ReturnType<typeof replay>>

// One run of each scenario is shared by the cases that read it, so each case
// checks one property and the database work happens once per scenario.
databaseSuite('the 8 Dec Sales Director run, replayed on a 128k window', () => {
  let run: Replay
  before(async () => { run = await replay('compaction-replay', salesDirector, 1_500_000) })

  test('saves all 30 emails to the Outbox, each with its findings, and ticks every plan step', () => {
    assert.equal(run.result.finalText, 'All 30 first emails wait in the Outbox.')
    assert.deepEqual(run.outbox.map(item => item.address).sort(), VENUES.map((_, index) => address(index)).sort())
    assert.ok(run.outbox.every(item => item.findings.length > 0), 'every email carries its findings')
    assert.equal(run.view.work?.plan.items.filter(item => item.status === 'done').length, VENUES.length)
  })

  test('fetches no page twice and searches for a to-do tool at most once', () => {
    assert.equal(run.network.size, VENUES.length)
    assert.deepEqual([...run.network.entries()].filter(([, count]) => count > 1), [], 'no page fetched twice')
    assert.ok(run.counters.catalogSearches <= 1, `searched for a to-do tool ${run.counters.catalogSearches} times`)
  })

  test('condenses repeatedly, retires older originals and keeps a save-turn read as a handle and preview', () => {
    assert.ok(run.condensations >= 3, `condensed ${run.condensations} times`)
    assert.ok(run.retired > 0, 'older originals were retired along the way')
    assert.ok(run.counters.fetchesInSaveTurn > 0, 'a page was fetched during a save turn')
    const preview = run.counters.requests.flat().find(message => message.role === 'tool'
      && (message.content ?? '').includes('[Save turn: the first 1,000 of'))
    assert.ok(preview && preview.content!.startsWith('[Retained evidence: '))
  })

  test('only appends between condensations, so the cached prefix holds', () => {
    assertAppendOnlyBetweenCondensations(run.counters)
  })
})

databaseSuite('a run that saves nothing', () => {
  let run: Replay
  before(async () => { run = await replay('compaction-stall', stuckAgent) })

  test('pauses where it is after three condensations with nothing new saved', () => {
    assert.equal(run.result.paused, true)
    assert.equal(run.result.pauseReason, 'no_progress')
    assert.equal(run.view.work?.stalled, true)
    assert.ok(run.condensations >= 4, `condensed ${run.condensations} times`)
  })

  test('is told after two empty condensations, with the review\'s verdict', () => {
    const notice = run.counters.requests.flat().find(message => message.role === 'user'
      && (message.content ?? '').includes('condensations of your working context have passed with nothing new saved'))
    assert.ok(notice?.content?.includes('A review of the recent work says: The same five pages again.'))
  })

  test('answers every repeat read from its saved copy', () => {
    assert.equal(run.network.size, 5, 'each page reached the network once; every repeat was the saved copy')
    assert.ok([...run.network.values()].every(count => count === 1))
    assert.ok(run.counters.requests.flat().some(message => (message.content ?? '').includes(
      '[Saved copy from earlier in this run, fetched ')), 'a repeat read answered from the saved copy')
  })
})
