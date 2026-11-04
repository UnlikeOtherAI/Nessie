import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import type { RunExecuteJobPayload } from '@nessie/schemas'

import { InferenceAbortedError } from '../inference-abort.js'
import { WORK_IDLE_LIMIT_MS } from '@nessie/runtime'
import { WorkIdleError } from '../work-idle.js'
import { RunInterruption, watchRunControl } from './run-control.js'
import { CLIENTS_SERVICE_BUDGET_SPENT } from './clients-service-setup.js'
import type { ThinkingRecorder } from './thinking-recorder.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import { beforeEach as beforeInferenceTest } from 'node:test'
import { routeInferenceTo } from '../inference-transport.fixture.js'

// Provider requests travel on the inference transport; this file stands its
// fake provider in for `globalThis.fetch`.
beforeInferenceTest(routeInferenceTo(() => globalThis.fetch))

// A streamed cloud model call listens to the run's Stop and Pause, and lives
// while it streams: every delta restarts the idle limit, the first token's
// included. The provider is a stream this test writes to by hand.

const MINUTE = 60_000
const encoder = new TextEncoder()
const sse = (payload: unknown): Uint8Array => encoder.encode(`data: ${JSON.stringify(payload)}\n\n`)
const delta = (content: string) => sse({ id: 'c', object: 'chat.completion.chunk', created: 0, model: 'mock-model',
  choices: [{ index: 0, delta: { content, role: 'assistant' }, finish_reason: null }] })

const settle = async (turns = 20): Promise<void> => {
  for (let turn = 0; turn < turns; turn += 1) await new Promise((resolve) => setImmediate(resolve))
}
/** Turn the event loop until the provider has the request, without moving the mocked clock. */
const requested = async (provider: { requests: number }): Promise<void> => {
  for (let turn = 0; turn < 500 && provider.requests === 0; turn += 1) await settle(1)
  assert.equal(provider.requests, 1, 'the model call never reached the provider')
  await settle()
}

const harness = async (t: TestContext, control?: AbortSignal) => {
  for (const [key, value] of Object.entries({ NESSIE_MODEL_PROVIDER: 'openai', NESSIE_MODEL_API_KEY: 'fixture',
    OPENAI_API_KEY: 'fixture', NESSIE_MODEL_BASE_URL: 'https://inference.fixture.invalid/v1' })) {
    const previous = process.env[key]
    process.env[key] = value
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous })
  }
  const provider = { requests: 0, push: (_bytes: Uint8Array): void => undefined, finish: (): void => undefined }
  const originalFetch = globalThis.fetch
  t.after(() => { globalThis.fetch = originalFetch })
  globalThis.fetch = async (_url, init) => {
    provider.requests += 1
    const body = new ReadableStream<Uint8Array>({ start(stream) {
      provider.push = (bytes) => stream.enqueue(bytes)
      provider.finish = () => {
        stream.enqueue(sse({ id: 'c', object: 'chat.completion.chunk', created: 0, model: 'mock-model',
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }))
        stream.enqueue(sse({ id: 'c', object: 'chat.completion.chunk', created: 0, model: 'mock-model', choices: [],
          usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } }))
        stream.enqueue(encoder.encode('data: [DONE]\n\n'))
        stream.close()
      }
      init?.signal?.addEventListener('abort', () => stream.error(init.signal?.reason), { once: true })
    } })
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }
  let budget = { limits: { maxTokens: 500_000, maxCalls: 1000, maxToolCalls: 2000,
    maxActiveMs: 2_700_000, maxWallMs: 2_700_000 },
  createdAt: new Date().toISOString(), reservations: [] as Array<{ state: string; tokens: number }> }
  const root = () => ({ id: 'run', createdAt: new Date(), status: 'running',
    goalOwnerKind: null, goalOwnerId: null, goalBudgetState: budget })
  const tx = { $executeRaw: async () => 1, run: {
    findUniqueOrThrow: async () => root(),
    update: async ({ data }: { data: { goalBudgetState?: typeof budget } }) => {
      if (data.goalBudgetState !== undefined) budget = data.goalBudgetState
      return root()
    },
  } }
  const prisma = {
    $transaction: async (work: (transaction: typeof tx) => Promise<unknown>) => work(tx),
    $queryRaw: async () => [], run: { findUnique: async () => ({ delegationRootRunId: null }) },
    inferenceProvider: { findFirst: async () => null }, modelPricingProfile: { findMany: async () => [] },
    budgetReservation: { deleteMany: async () => ({ count: 0 }) },
    tokenLedgerEvent: { createMany: async () => ({ count: 1 }) },
  } as unknown as ExecutionDependencies['prisma']
  const payload = { actorContext: { actionContext: { requestId: 'fixture' },
    actor: { actorId: 'person', actorType: 'user' },
    tenant: { organizationId: 'org', projectId: 'project', teamId: 'team' },
  } } as unknown as RunExecuteJobPayload
  // A run whose reply is withheld from the live lane, so the fixture needs no transport.
  const context = { agent: { id: 'agent', agentKind: 'shared', effort: 'none', name: 'Maxis',
    model: 'mock-model', provider: 'openai', parentAgentId: null }, channel: { organizationId: 'org' },
  run: { id: 'run', createdAt: new Date(), threadId: 'thread', replyPlacement: null, delegationAwaitingResults: true },
  task: { id: 'task' } } as unknown as RunContext
  const { createRunInference } = await import('./run-inference.js')
  const inference = createRunInference({ prisma } as ExecutionDependencies, payload, context, {
    budgetModelOverride: null, subscription: null, utilityModel: null,
    thinkingRecorder: { appendReasoning: async () => undefined } as unknown as ThinkingRecorder,
    ...(control ? { controlSignal: () => control } : {}),
  })
  const messages = [{ role: 'user' as const, content: 'Draft the quarterly summary.' }]
  return { budget: () => budget, inference, messages, provider }
}

for (const kind of ['stop', 'pause'] as const) {
  test(`${kind === 'stop' ? 'Stop' : 'Pause'} ends a streamed model call in flight, and closes its liability`,
    async (t) => {
      const control = new AbortController()
      const h = await harness(t, control.signal)
      const call = h.inference.runMain(h.messages, []).catch((error: unknown) => error)
      await requested(h.provider)
      h.provider.push(delta('The quarter'))
      await settle()
      control.abort(new RunInterruption(kind))
      const error = await call
      assert.ok(error instanceof InferenceAbortedError, 'an interrupted call is stopped, never a provider failure')
      assert.equal(h.provider.requests, 1)
      assert.equal(h.budget().reservations.at(-1)?.state, 'confirmed',
        'an unknown outcome would refuse the Continue that follows a Pause')
    })
}

test('a service deadline ends a stalled streamed inference at ten minutes without another tool call', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: Date.now() })
  const watch = watchRunControl({ run: { findUnique: async () => null } } as never, 'service-run',
    { at: new Date(Date.now() + 600_000), reason: new Error(CLIENTS_SERVICE_BUDGET_SPENT) })
  t.after(watch.dispose)
  const h = await harness(t, watch.signal)
  const call = h.inference.runMain(h.messages, []).catch((error: unknown) => error)
  await requested(h.provider)
  h.provider.push(delta('Checking the booking'))
  await settle()
  t.mock.timers.tick(599_999)
  assert.equal(watch.signal.aborted, false)
  t.mock.timers.tick(1)
  await settle()
  assert.ok(await call instanceof Error)
  assert.equal(watch.signal.reason.message, CLIENTS_SERVICE_BUDGET_SPENT)
  assert.equal(h.provider.requests, 1, 'an expired service must not retry inference')
})

test('a streamed call that keeps streaming is never cut off, its first token waited for', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
  const h = await harness(t)
  const call = h.inference.runMain(h.messages, [])
  await requested(h.provider)
  // The first token arrives 29 minutes in, then one every 29 minutes for two hours.
  for (let beat = 0; beat < 5; beat += 1) {
    t.mock.timers.tick(29 * MINUTE)
    await settle()
    h.provider.push(delta(`part ${beat} `))
    await settle()
  }
  h.provider.finish()
  const result = await call
  assert.match(result.outputText, /^part 0 part 1 part 2 part 3 part 4 $/)
})

test('a streamed call silent for the whole idle limit is cut off, naming the model', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
  const h = await harness(t)
  const call = h.inference.runMain(h.messages, []).catch((error: unknown) => error)
  await requested(h.provider)
  h.provider.push(delta('Starting'))
  await settle()
  t.mock.timers.tick(WORK_IDLE_LIMIT_MS - 1)
  await settle()
  t.mock.timers.tick(1)
  await settle()
  const error = await call
  assert.ok(error instanceof WorkIdleError, `expected the idle cut-off, got ${String(error)}`)
  assert.equal(error.subject, 'mock-model')
  assert.equal(error.minutes, 30)
  assert.equal(h.budget().reservations.at(-1)?.state, 'unknown', 'a silent provider is an unknown outcome')
})
