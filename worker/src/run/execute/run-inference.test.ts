import assert from 'node:assert/strict'
import test from 'node:test'
import type { InvocationRecord } from '@nessie/runtime'

import type { RunExecuteJobPayload } from '@nessie/schemas'

import type { ThinkingRecorder } from './thinking-recorder.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import { coverProviderInputComponent } from './provenanced-provider-input.js'
import { CompletionReviewFormatError, reviewFollowUp } from '../follow-up-review.js'
import { persistInvocationLedgerEvents } from '../inference.js'
import { reviewProposedToolAction } from './auto-review.js'
import { reviewDiscovery } from './discovery-review.js'
import { reserveChildInferenceAfterSibling } from './root-budget-retry.js'
import { beforeEach as beforeInferenceTest } from 'node:test'
import { routeInferenceTo } from '../inference-transport.fixture.js'

// Provider requests travel on the inference transport; this file stands its
// fake provider in for `globalThis.fetch`.
beforeInferenceTest(routeInferenceTo(() => globalThis.fetch))

let localTechnicalBudget = {
  limits: { maxTokens: 500_000, maxCalls: 1000, maxToolCalls: 2000,
    maxActiveMs: 2_700_000, maxWallMs: 2_700_000 },
  createdAt: new Date().toISOString(), reservations: [] as unknown[],
}

const deps = {
  prisma: { run: { findUnique: async () => ({ delegationRootRunId: null }) },
    $transaction: async (work: (tx: unknown) => Promise<unknown>) => work({
      $executeRaw: async () => 1, run: {
        findUniqueOrThrow: async () => ({ id: 'run', createdAt: new Date(), status: 'running',
          goalOwnerKind: null, goalOwnerId: null, goalBudgetState: localTechnicalBudget }),
        update: async ({ data }: { data: {
          goalBudgetState?: typeof localTechnicalBudget; inferenceAllowanceDenial?: unknown
        } }) => {
          if (data.goalBudgetState !== undefined) localTechnicalBudget = data.goalBudgetState
          return {}
        },
      },
    }),
  },
} as unknown as ExecutionDependencies
const payload = {
  actorContext: {
    actionContext: { requestId: 'r' },
    actor: { actorId: 'u', actorType: 'user' },
    tenant: { organizationId: 'o', projectId: 'p', teamId: 't' },
  },
} as unknown as RunExecuteJobPayload
const context = {
  agent: {
    agentKind: 'shared', effort: 'low', executionMode: 'inference', id: 'a',
    model: 'only-local', name: 'A', parentAgentId: null, provider: 'local/ollama', systemPrompt: null,
  },
  channel: { organizationId: 'o' },
  run: { createdAt: new Date(), id: 'run', replyPlacement: null, threadId: 'thread' },
  task: { id: 'task' },
} as unknown as RunContext

test('review labels and format diagnostics reach the first durable metering write', async (t) => {
  const { createMockLlmServer, parseScenario } = await import('@nessie/mock-llm')
  const scenario = parseScenario({ name: 'review-metering', turns: [{ text: 'Main answer.',
    usage: { inputTokens: 20, outputTokens: 10 } }],
    utility: { text: '{"verdict":"allow","reason":"Routine review."}',
      usage: { inputTokens: 20, outputTokens: 10 } } })
  const server = await createMockLlmServer({ scenario })
  t.after(() => server.close())
  for (const [key, value] of Object.entries({ NESSIE_MODEL_PROVIDER: 'openai',
    NESSIE_MODEL_API_KEY: 'mock-token', OPENAI_API_KEY: 'mock-token', NESSIE_MODEL_BASE_URL: `${server.url}/v1` })) {
    const previous = process.env[key]
    process.env[key] = value
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous })
  }
  const originalFetch = globalThis.fetch
  const requestModels: string[] = []
  let rejectProvider = false
  let emptyOptionalReview = false
  const diagnosticSecret = `sk-${'x'.repeat(48)}`
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    assert.ok(url.startsWith(`${server.url}/`), 'inference must stay on the mock provider')
    if (typeof init?.body === 'string') {
      const body = JSON.parse(init.body) as { model?: string }
      if (body.model) requestModels.push(body.model)
    }
    if (emptyOptionalReview) return new Response(JSON.stringify({
      id: 'empty-review', model: 'mock-model', choices: [{ index: 0,
        message: { role: 'assistant', content: '', reasoning_content: 'Incomplete private reasoning.' },
        finish_reason: 'length' }],
      usage: { prompt_tokens: 20, completion_tokens: 1200, total_tokens: 1220 },
    }), { status: 200, headers: { 'content-type': 'application/json' } })
    if (rejectProvider) return new Response(JSON.stringify({ error: {
      message: `Primary fixture rejection ${diagnosticSecret}`, type: 'invalid_request_error', code: 'invalid_request',
    } }), { status: 400, headers: { 'content-type': 'application/json' } })
    const response = await originalFetch(input, init)
    if (!response.headers.get('content-type')?.includes('application/json')) return response
    const body = await response.json() as { usage?: { prompt_tokens_details?: { cached_tokens: number } } }
    if (body.usage) body.usage.prompt_tokens_details = { cached_tokens: 7 }
    return new Response(JSON.stringify(body), { status: response.status, headers: response.headers })
  }
  t.after(() => { globalThis.fetch = originalFetch })
  // Production captures configuration on import; bind it to this test server first.
  const { createRunInference } = await import('./run-inference.js')
  type Row = { inferenceInvocationId: string; totalTokens: number | null; metadata: Record<string, unknown> }
  const ledger = new Map<string, Row>()
  let technicalBudget = { limits: { maxTokens: 500_000, maxCalls: 1000,
    maxToolCalls: 2000, maxActiveMs: 2_700_000, maxWallMs: 2_700_000 },
  createdAt: new Date().toISOString(), reservations: [] as unknown[] }
  const technicalRoot = () => ({ id: 'run', createdAt: new Date(), status: 'running',
    goalOwnerKind: null, goalOwnerId: null, goalBudgetState: technicalBudget })
  const budgetTx = { $executeRaw: async () => 1, run: {
    findUniqueOrThrow: async () => technicalRoot(),
    update: async ({ data }: { data: {
      goalBudgetState?: typeof technicalBudget; inferenceAllowanceDenial?: unknown
    } }) => {
      if (data.goalBudgetState !== undefined) technicalBudget = data.goalBudgetState
      return technicalRoot()
    },
  } }
  const prisma = {
    $transaction: async (work: (tx: typeof budgetTx) => Promise<unknown>) => work(budgetTx),
    $queryRaw: async () => [],
    run: { findUnique: async () => ({ delegationRootRunId: null, modelSubscription: null }) },
    inferenceProvider: { findFirst: async () => null },
    modelPricingProfile: { findMany: async () => [] },
    budgetReservation: { deleteMany: async () => ({ count: 0 }) },
    tokenLedgerEvent: { createMany: async ({ data, skipDuplicates }: { data: Row[]; skipDuplicates: boolean }) => {
      assert.equal(skipDuplicates, true)
      for (const row of data) if (!ledger.has(row.inferenceInvocationId)) {
        ledger.set(row.inferenceInvocationId, structuredClone(row))
      }
      return { count: data.length }
    } },
  } as unknown as ExecutionDependencies['prisma']
  const inference = createRunInference({ ...deps, prisma }, payload, {
    ...context, agent: { ...context.agent, model: 'mock-model', provider: 'openai' },
  }, { budgetModelOverride: null, subscription: null,
    thinkingRecorder: {} as ThinkingRecorder, utilityModel: null })
  const sink: InvocationRecord[] = []
  const messages = [{ role: 'user' as const, content: 'Read the disk once.' }]
  await reviewFollowUp(inference.runUtility, messages, 'Disk: 1 TB.', sink)
  const first = ledger.get(sink[0]!.invocationId)!
  assert.equal(first.metadata.utilityPurpose, 'follow_up_review')
  assert.equal(first.metadata.completionReviewAttempt, 1)
  assert.equal(first.metadata.completionReviewFormat, undefined)
  assert.equal(first.totalTokens, 30)
  assert.equal(first.metadata.stageId, 'direct', 'provider metadata survives the added tags')
  const workerInference = createRunInference({ ...deps, prisma }, payload, {
    ...context, agent: { ...context.agent, model: 'parent-selected', provider: 'openai', effort: 'high' },
  }, { budgetModelOverride: null, subscription: null, thinkingRecorder: {} as ThinkingRecorder,
    utilityModel: { model: 'cheaper-utility', provider: 'openai' } })
  const child = await workerInference.runWorker(messages, [])
  assert.equal(requestModels.at(-1), 'parent-selected', 'task workers never substitute the utility model')
  assert.equal(workerInference.workerModelSnapshot.effort, 'high')
  assert.equal(ledger.get(child.invocations[0]!.invocationId)!.metadata.taskWorker, true)
  assert.equal(technicalBudget.reservations.length, 2, 'main utility and task worker spend the same admitted root')
  await assert.rejects(workerInference.runWorker([{ role: 'user', content: 'Inspect this image.',
    images: [{ mime: 'image/png', dataBase64: 'AA==' }] }], []), /no verified input capacity/)
  assert.equal(technicalBudget.reservations.length, 2, 'unknown image capacity cannot reserve or dispatch')
  assert.equal(child.invocations[0]!.usage.cacheReadTokens, 7)
  assert.equal(child.invocations[0]!.usage.inputTokens, 13)
  // Canonical input excludes cache reads. Settlement must still count all 30.
  const firstReservation = technicalBudget.reservations[0] as { tokens: number }
  assert.equal(firstReservation.tokens, 30, 'confirmed ordinary input/output releases only unused liability')
  for (const [text, format] of [['invalid json', 'invalid_json'], ['{}', 'invalid_schema']]) {
    scenario.completionReview = { text: text!, latencyMs: 0, usage: { inputTokens: 20, outputTokens: 10 } }
    await assert.rejects(reviewFollowUp(inference.runUtility, messages, 'Disk: 1 TB.', sink, null,
      { malformedOutput: 'previous invalid review' }), CompletionReviewFormatError)
    const recorded = ledger.get(sink.at(-1)!.invocationId)!
    assert.equal(recorded.metadata.utilityPurpose, 'follow_up_review')
    assert.equal(recorded.metadata.completionReviewAttempt, 2)
    assert.equal(recorded.metadata.completionReviewFormat, format)
    assert.ok(Array.isArray(recorded.metadata.completionReviewIssues))
    assert.ok(!JSON.stringify(recorded.metadata).includes('previous invalid review'))
  }
  const action = await reviewProposedToolAction(inference.runUtility, { toolName: 'disk', args: {} })
  assert.equal(action.verdict, 'allow')
  assert.equal(ledger.get(action.invocations[0]!.invocationId)?.metadata.utilityPurpose, 'reviewer')
  assert.equal(ledger.size, 5, 'every review and worker call is metered before terminal persistence')
  await persistInvocationLedgerEvents(prisma, {
    actorContext: payload.actorContext, agentId: context.agent.id, runId: context.run.id,
    invocations: [...sink, ...action.invocations],
  })
  assert.equal(ledger.size, 5, 'terminal persistence remains idempotent')
  assert.deepEqual(ledger.get(sink[0]!.invocationId), first)
  emptyOptionalReview = true
  const optionalSink: InvocationRecord[] = []
  const beforeOptional = requestModels.length
  const emptyVerdict = await reviewDiscovery({
    inference: { ...inference, decide: null },
    messages: [coverProviderInputComponent({ role: 'user', content: 'Find the release note.' }, 'direct_prompt')],
    initialMessages: [], invocationSink: optionalSink,
    evidence: { emptySearches: 2, discoveryCalls: 2, recent: [],
      proposed: [{ tool: 'kb_list', arguments: {} }] },
  })
  emptyOptionalReview = false
  assert.equal(emptyVerdict, null, 'an empty optional verdict cannot refuse discovery')
  assert.equal(requestModels.length, beforeOptional + 1, 'no repair or retry call is added')
  assert.equal(optionalSink.length, 1)
  const emptyRow = ledger.get(optionalSink[0]!.invocationId)!
  assert.equal(emptyRow.totalTokens, 1220, 'reasoning-only usage remains fully charged')
  assert.equal(emptyRow.metadata.responseEmpty, true)
  assert.equal(emptyRow.metadata.reviewKind, 'discovery_continuation')
  assert.equal(emptyRow.metadata.discoveryVerdict, 'invalid')
  assert.equal((technicalBudget.reservations.at(-1) as { state: string }).state, 'confirmed')
  assert.equal(ledger.size, 6)
  technicalBudget.reservations.push({ invocationId: 'concurrent-tool', state: 'reserved',
    tokens: 0, calls: 0, toolCalls: 1, activeMs: technicalBudget.limits.maxActiveMs })
  const requestsBeforeContention = requestModels.length
  await reserveChildInferenceAfterSibling(prisma, {
    rootRunId: context.run.id, invocationId: 'waiting-child', inputTokens: 1,
    maxOutputTokens: 10, activeMs: 1000, child: true,
  }, undefined, 20)
  assert.equal(requestModels.length, requestsBeforeContention, 'held capacity cannot dispatch or downgrade')
  assert.equal(ledger.size, 6)
  technicalBudget.reservations.splice(-2)
  rejectProvider = true
  const requestsBeforeFailure = requestModels.length
  const { callInferenceWithRetry } = await import('../inference-retry.js')
  let primary: Error & { invocation?: InvocationRecord; rootInferenceUsageUnknown?: boolean } | undefined
  await assert.rejects(callInferenceWithRetry(messages, msgs => inference.runMain(msgs, []),
    { remaining: 6, total: 6 }, 1000), error => {
    assert(error instanceof Error)
    primary = error
    assert.match(error.message, /Primary fixture rejection/)
    assert(!error.message.includes(diagnosticSecret))
    return true
  })
  assert.equal(requestModels.length, requestsBeforeFailure + 1, 'unknown liability never retries or reviews')
  assert.equal(primary?.rootInferenceUsageUnknown, true)
  assert(primary?.invocation)
  assert.deepEqual(primary.invocation.usage, {}, 'unknown usage stays unknown rather than fabricated zero')
  const failed = ledger.get(primary.invocation.invocationId)!
  assert.equal(failed.totalTokens, null)
  assert.match(String(failed.metadata.errorMessage), /Primary fixture rejection/)
  assert(!JSON.stringify(failed.metadata).includes(diagnosticSecret))
  assert.equal(ledger.size, 7, 'the failed physical request reaches the canonical ledger before throwing')
  await persistInvocationLedgerEvents(prisma, { actorContext: payload.actorContext,
    agentId: context.agent.id, runId: context.run.id, invocations: [primary.invocation] })
  assert.equal(ledger.size, 7, 'terminal recovery cannot duplicate the failed request')
  assert.equal((technicalBudget.reservations.at(-1) as { state: string }).state, 'unknown')
})

test('a local-device pin cannot fall through to the Ledger provider resolver', async () => {
  const { createRunInference } = await import('./run-inference.js')
  const inference = createRunInference(deps, payload, context, {
    budgetModelOverride: null,
    local: {
      binding: {
        bindingId: 'local-binding', hostEpoch: 1, hostId: 'host',
        manifestDigest: 'a'.repeat(64), modelName: 'only-local', numCtx: 8192, revision: 1,
      },
      runFence: 'fence',
    },
    subscription: null,
    thinkingRecorder: {} as ThinkingRecorder,
    utilityModel: null,
  })

  await assert.rejects(
    inference.runMain([coverProviderInputComponent(
      { content: 'No cloud fallback.', role: 'user' }, 'direct_prompt',
    )], []),
    /secure storage/,
  )
})

test('local image preparation follows the pinned endpoint capability', async () => {
  const { createRunInference } = await import('./run-inference.js')
  for (const supportsVision of [false, true]) {
    localTechnicalBudget = { ...localTechnicalBudget, createdAt: new Date().toISOString(), reservations: [] }
    let prepared: boolean | undefined
    const inference = createRunInference(deps, payload, context, {
      budgetModelOverride: null,
      local: { binding: { bindingId: 'binding', hostEpoch: 1, hostId: 'host', manifestDigest: 'a'.repeat(64),
        modelName: 'only-local', numCtx: 8192, revision: 1, supportsVision }, runFence: 'fence' },
      subscription: null, thinkingRecorder: {} as ThinkingRecorder, utilityModel: null,
    })
    await assert.rejects(inference.runMain([coverProviderInputComponent(
      { role: 'user', content: 'Read the photograph' }, 'conversation',
    )], [], { prepareMessages: async (messages, model) => {
      prepared = model.supportsVision
      return messages
    } }), /secure storage/)
    assert.equal(prepared, supportsVision)
  }
})

test('a local pre-dispatch timeout keeps its classification without inventing usage liability', async () => {
  localTechnicalBudget = { ...localTechnicalBudget, createdAt: new Date().toISOString(), reservations: [] }
  const { createRunInference } = await import('./run-inference.js')
  const { callInferenceWithRetry } = await import('../inference-retry.js')
  const secret = `sk-${'x'.repeat(48)}`
  const timeout = new DOMException(`Local request timed out ${secret}`, 'TimeoutError')
  let dispatches = 0
  const timedOutDeps = Object.create(deps) as ExecutionDependencies
  Object.defineProperty(timedOutDeps, 'atRestEncryptionKeyRing', { get: () => {
    dispatches += 1
    throw timeout
  } })
  const inference = createRunInference(timedOutDeps, payload, context, {
    budgetModelOverride: null,
    local: { binding: { bindingId: 'local-binding', hostEpoch: 1, hostId: 'host',
      manifestDigest: 'a'.repeat(64), modelName: 'only-local', numCtx: 8192, revision: 1 }, runFence: 'fence' },
    subscription: null, thinkingRecorder: {} as ThinkingRecorder, utilityModel: null,
  })
  const messages = [coverProviderInputComponent({ content: 'Connection check.', role: 'user' }, 'direct_prompt')]
  await assert.rejects(callInferenceWithRetry(messages, input => inference.runMain(input, []),
    { remaining: 0, total: 0 }, 1000), error => {
    assert.equal(error, timeout)
    assert.equal(timeout.name, 'TimeoutError')
    assert.match(timeout.message, /Local request timed out/)
    assert(!timeout.message.includes(secret))
    assert.notEqual((timeout as Error & { rootInferenceUsageUnknown?: boolean }).rootInferenceUsageUnknown, true)
    return true
  })
  assert.equal(dispatches, 1, 'the configured retry budget ends the setup attempt')
  assert.equal(localTechnicalBudget.reservations.length, 0, 'no model request was published or reserved')
})

test('a revoked retained source fences task workers before local credential dispatch', async () => {
  const { createRunInference } = await import('./run-inference.js')
  let checks = 0
  const fenced = { ...context, assertContextSources: async () => {
    checks += 1
    throw new Error('retained-source-revoked')
  } } as RunContext
  const inference = createRunInference(deps, payload, fenced, {
    budgetModelOverride: null,
    local: { binding: { bindingId: 'local-binding', hostEpoch: 1, hostId: 'host',
      manifestDigest: 'a'.repeat(64), modelName: 'only-local', numCtx: 8192, revision: 1 }, runFence: 'fence' },
    subscription: null, thinkingRecorder: {} as ThinkingRecorder, utilityModel: null,
  })
  await assert.rejects(inference.runWorker([coverProviderInputComponent(
    { content: 'Previously permitted source', role: 'user' }, 'direct_prompt',
  )], []), /retained-source-revoked/)
  assert.equal(checks, 1)
})
