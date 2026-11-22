import assert from 'node:assert/strict'
import test from 'node:test'
import { ToolCatalog, type ProviderMessage } from '@nessie/runtime'
import { investigationFixture, snippet } from './investigation-publication.fixture.js'
import { pinnedRunCloudModelFields } from '@nessie/team-admin'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { ExecutionDependencies, RunContext } from './types.js'
import type { ThinkingRecorder } from './thinking-recorder.js'
import { createConsumedSourceSink } from './disclosure-basis.js'
import { beforeEach as beforeInferenceTest } from 'node:test'
import { routeInferenceTo } from '../inference-transport.fixture.js'

// Provider requests travel on the inference transport; this file stands its
// fake provider in for `globalThis.fetch`.
beforeInferenceTest(routeInferenceTo(() => globalThis.fetch))

// Exercise the actual run factory, root ledger, graph and DeepSeek wire adapter.
// Contents are synthetic; only the observed production input bound is retained.
test('main and resumed pinned task workers reserve advertised DeepSeek capacity before transport', async (t) => {
  for (const [key, value] of Object.entries({ NESSIE_MODEL_PROVIDER: 'deepseek',
    NESSIE_MODEL_API_KEY: 'fixture', NESSIE_MODEL_BASE_URL: 'https://ledger.unlikeotherai.com/v1/openai',
    NESSIE_MODEL_NAME: 'other-default' })) {
    const previous = process.env[key]
    process.env[key] = value
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous })
  }
  const { createRunInference } = await import('./run-inference.js')
  const tools = new ToolCatalog([{ capabilityId: 'fixture', capabilityLabel: 'Fixture',
    capabilityBrief: 'Fixture', summary: 'Fixture', descriptor: {
      toolName: 'fixture', description: 'Fixture', inputSchema: { type: 'object' },
    } }]).snapshot().descriptors
  const messages: ProviderMessage[] = [
    { role: 'system', content: 'Synthetic stable instructions.' },
    { role: 'system', content: 'Synthetic working state.' },
    { role: 'system', content: 'Synthetic tool directory.' },
    { role: 'user', content: '' },
  ]
  const targetInputTokens = 26_350
  messages[3]!.content = 'x'.repeat(targetInputTokens - 4096 -
    Buffer.byteLength(JSON.stringify({ messages, tools })))
  assert.equal(Buffer.byteLength(JSON.stringify({ messages, tools })) + 4096, targetInputTokens)
  assert.equal(500_000 - targetInputTokens, 473_650, 'the original run allowance exceeds the provider maximum')

  type Reservation = { tokens: number; state: string }
  const runId = '55555555-5555-4555-8555-555555555555'
  let budget = { limits: { maxTokens: 500_000, maxCalls: 1000, maxToolCalls: 2000,
    maxActiveMs: 2_700_000, maxWallMs: 2_700_000 }, createdAt: new Date().toISOString(),
  reservations: [] as Reservation[] }
  const root = () => ({ id: runId, createdAt: new Date(), status: 'running',
    goalOwnerKind: null, goalOwnerId: null, goalBudgetState: budget })
  const tx = { $executeRaw: async () => 1, run: {
    findUniqueOrThrow: async () => root(),
    update: async ({ data }: { data: { goalBudgetState: typeof budget } }) => {
      budget = data.goalBudgetState
      return root()
    },
  } }
  const prisma = { $transaction: async (work: (tx: unknown) => Promise<unknown>) => work(tx),
    $queryRaw: async () => [], run: { findUnique: async () => ({ delegationRootRunId: null }) },
    inferenceProvider: { findFirst: async () => null },
    modelPricingProfile: { findMany: async () => [] }, budgetReservation: { deleteMany: async () => ({ count: 0 }) },
    tokenLedgerEvent: { createMany: async () => ({ count: 1 }) },
  } as unknown as ExecutionDependencies['prisma']
  const deps = { prisma, ledgerIdentity: { requestHeaders: async () => ({ 'x-fixture-principal': 'requester' }) },
    realtimeTransport: { publishSse: async () => {} } } as unknown as ExecutionDependencies
  const payload = { actorContext: { actionContext: { requestId: 'fixture' },
    actor: { actorId: 'person', actorType: 'user' }, tenant: { organizationId: 'org', projectId: 'project', teamId: 'team' },
  } } as unknown as RunExecuteJobPayload
  const context = { agent: { id: 'agent', agentKind: 'shared', effort: 'low', model: 'deepseek-v4-flash',
    provider: 'deepseek', parentAgentId: null }, channel: { organizationId: 'org' },
  boundAgentIds: [], consumedSources: createConsumedSourceSink(),
  run: { id: runId, createdAt: new Date(), threadId: 'thread', replyPlacement: null }, task: { id: 'task' },
  } as unknown as RunContext
  const options = { subscription: null,
    thinkingRecorder: { appendReasoning: async () => {} } as unknown as ThinkingRecorder,
    utilityModel: { effort: 'low' as const, model: 'cheaper-utility', provider: 'openai' } }
  let listings = 0
  let requests = 0
  let beforeFrame: (() => void) | undefined
  let failListing = false
  let expectedOutput = 393_216
  let advertisedOutput = 393_216
  let expectedProvider = 'deepseek'
  let expectedModel = 'deepseek-v4-flash'
  const fetch = globalThis.fetch
  t.after(() => { globalThis.fetch = fetch })
  globalThis.fetch = async (url, init) => {
    assert.ok(String(url).startsWith('https://ledger.unlikeotherai.com/'), 'fixture must never contact a real provider')
    if (String(url).endsWith('/models')) {
      assert.equal(new Headers(init?.headers).get('x-fixture-principal'), 'requester')
      listings++
      if (failListing) return new Response(null, { status: 503 })
      return Response.json({ data: [
        { id: expectedModel, kind: 'service', service: { id: expectedProvider, name: 'Fixture' },
          max_output_tokens: advertisedOutput },
      ] })
    }
    requests++
    assert.ok(String(url).endsWith(expectedProvider === 'kimi' ? '/kimi/messages'
      : `/${expectedProvider}/chat/completions`))
    const body = JSON.parse(String(init?.body))
    assert.equal(body.model, expectedModel)
    assert.equal(body.max_tokens ?? body.max_completion_tokens, expectedOutput)
    if (expectedProvider !== 'kimi') assert.equal(body.reasoning_effort, 'low')
    assert.equal(body.tools.length, 1)
    assert.deepEqual(body.tool_choice, expectedProvider === 'kimi' ? { type: 'auto' } : 'auto')
    assert.equal(budget.reservations.at(-1)?.state, 'reserved')
    assert.equal(budget.reservations.at(-1)?.tokens, targetInputTokens + expectedOutput,
      'the root must reserve the same bound sent over the wire')
    if (body.stream) {
      assert.deepEqual(body.thinking, { type: 'enabled' })
      beforeFrame?.()
      const chunk = { id: 'fixture', model: body.model, choices: [
        { index: 0, delta: { content: beforeFrame ? snippet : 'Synthetic answer.', ...(beforeFrame ? { reasoning_content: 'Pending reasoning' } : {}) }, finish_reason: 'stop' },
      ], usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } }
      return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`,
        { headers: { 'content-type': 'text/event-stream' } })
    }
    if (expectedProvider === 'kimi') return Response.json({
      content: [{ type: 'text', text: 'Synthetic answer.' }], stop_reason: 'end_turn',
      usage: { input_tokens: 20, output_tokens: 10 },
    })
    return Response.json({ id: 'fixture', model: body.model, choices: [
      { index: 0, message: { role: 'assistant', content: 'Synthetic answer.' }, finish_reason: 'stop' },
    ], usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } })
  }
  const main = createRunInference(deps, payload, context, options)
  await main.runMain(messages, tools)
  assert.equal(listings, 1, 'capacity discovery is carried through dispatch, not fetched twice')
  assert.equal(budget.reservations[0]?.tokens, 30, 'confirmed usage releases only unused liability')

  // Resume uses the same persisted cloud projection as RunContext loading.
  // Editing the Agent/default/utility model does not change that assignment.
  const resumed = { ...context, agent: { ...context.agent, provider: 'openai', model: 'edited-model',
    ...pinnedRunCloudModelFields({ outcomeModelProvider: 'deepseek', outcomeModel: 'deepseek-v4-flash' }) },
  workerAssignment: { model: main.workerModelSnapshot } } as RunContext
  const worker = createRunInference(deps, payload, resumed, options)
  await worker.runWorker(messages, tools)
  assert.equal(listings, 2)
  assert.equal(requests, 2)
  assert.equal(worker.workerModelSnapshot.model, 'deepseek-v4-flash')
  assert.equal(worker.workerModelSnapshot.effort, 'low')
  expectedOutput = 12_000
  await worker.runMain(messages, tools, { stream: false, maxOutputTokens: expectedOutput })
  assert.equal(listings, 3)

  for (const [provider, model, maximum] of [
    ['meta', 'muse-spark-fixture', 24_000], ['kimi', 'kimi-for-coding', 32_000],
  ] as const) {
    expectedProvider = provider
    expectedModel = model
    advertisedOutput = maximum
    expectedOutput = maximum
    const selected = createRunInference(deps, payload, {
      ...context, agent: { ...context.agent, provider, model },
    }, options)
    await selected.runMain(messages, tools, { stream: false })
    assert.equal(selected.workerModelSnapshot.provider, provider)
    assert.equal(selected.workerModelSnapshot.model, model)
  }
  assert.equal(listings, 5, 'each hosted service has one exact catalogue lookup')
  failListing = true
  const reservations = budget.reservations.length
  await assert.rejects(worker.runMain(messages, tools), /catalog request failed/)
  assert.equal(budget.reservations.length, reservations, 'unverified lookup cannot create output liability')
  assert.equal(requests, 5, 'failed catalogue discovery cannot dispatch a paid request')

  // The source is readable at dispatch. Revoke it inside the transport, before the
  // real provider adapter delivers the first reasoning and visible text frames.
  const evidence = investigationFixture()
  await evidence.admitTrigger()
  expectedProvider = 'deepseek'
  expectedModel = 'deepseek-v4-flash'
  expectedOutput = advertisedOutput = 393_216
  failListing = false
  beforeFrame = () => { evidence.access.readable = false }
  const investigation = createRunInference({ ...deps,
    prisma: Object.assign(Object.create(prisma), evidence.deps.prisma, { $transaction: prisma.$transaction }),
    realtimeTransport: evidence.deps.realtimeTransport,
  }, evidence.payload, { ...evidence.context, agent: { ...context.agent, id: evidence.context.agent.id } }, {
    ...options, thinkingRecorder: {
      appendReasoning: async (text: string) => { evidence.activity.push(text) },
    } as ThinkingRecorder,
  })
  const draft = await investigation.runMain(messages, tools)
  assert.equal(draft.outputText, snippet)
  assert.deepEqual(evidence.activity, [], 'provider text, redactor tail and reasoning never reached public activity')
  assert.equal(investigation.consumeStreamedFlag(), false)
})
