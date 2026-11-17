import assert from 'node:assert/strict'
import test, { beforeEach as beforeInferenceTest } from 'node:test'
import type { ProviderMessage } from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { ExecutionDependencies, RunContext } from './types.js'
import type { ThinkingRecorder } from './thinking-recorder.js'
import { createConsumedSourceSink } from './disclosure-basis.js'
import { routeInferenceTo } from '../inference-transport.fixture.js'

// Provider requests travel on the inference transport; this file stands its
// fake provider in for `globalThis.fetch`.
beforeInferenceTest(routeInferenceTo(() => globalThis.fetch))

// The helper's callers parse its answer as JSON. The request must therefore
// ask the provider for a JSON object: the option alone never reached the wire.
test('the low-cost helper asks the provider for a JSON object, on the Low tier, with no tools', async (t) => {
  for (const [key, value] of Object.entries({ NESSIE_MODEL_PROVIDER: 'deepseek',
    NESSIE_MODEL_API_KEY: 'fixture', NESSIE_MODEL_BASE_URL: 'https://ledger.unlikeotherai.com/v1/openai',
    NESSIE_MODEL_NAME: 'other-default' })) {
    const previous = process.env[key]
    process.env[key] = value
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous })
  }
  const { createRunInference } = await import('./run-inference.js')
  const runId = '66666666-6666-4666-8666-666666666666'
  let budget = { limits: { maxTokens: 500_000, maxCalls: 1000, maxToolCalls: 2000,
    maxActiveMs: 2_700_000, maxWallMs: 2_700_000 }, createdAt: new Date().toISOString(),
  reservations: [] as Array<{ tokens: number; state: string }> }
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
    utilityModel: { effort: 'low' as const, model: 'cheaper-utility', provider: 'deepseek' } }

  const bodies: Array<Record<string, unknown>> = []
  const fetch = globalThis.fetch
  t.after(() => { globalThis.fetch = fetch })
  globalThis.fetch = async (url, init) => {
    assert.ok(String(url).startsWith('https://ledger.unlikeotherai.com/'), 'fixture must never contact a real provider')
    if (String(url).endsWith('/models')) {
      return Response.json({ data: [
        { id: 'cheaper-utility', kind: 'service', service: { id: 'deepseek', name: 'Fixture' }, max_output_tokens: 8192 },
      ] })
    }
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>
    bodies.push(body)
    return Response.json({ id: 'fixture', model: body.model, choices: [
      { index: 0, message: { role: 'assistant', content: '{"suitable":[]}' }, finish_reason: 'stop' },
    ], usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } })
  }

  const inference = createRunInference(deps, payload, context, options)
  assert.equal(inference.lowCostHelper?.configured, true)
  const messages: ProviderMessage[] = [
    { role: 'system', content: 'Answer with one JSON object.' },
    { role: 'user', content: 'Listings: []' },
  ]
  const result = await inference.lowCostHelper!.run('app-vetting', messages,
    { utilityPurpose: 'utility', responseFormat: { type: 'json_object' } })

  assert.equal(bodies.length, 1)
  assert.equal(bodies[0]!.model, 'cheaper-utility', 'the helper runs on the Low tier, not the run’s own model')
  assert.deepEqual(bodies[0]!.response_format, { type: 'json_object' })
  assert.equal(bodies[0]!.tools, undefined, 'a helper call carries no tools')
  assert.equal(bodies[0]!.stream ?? false, false)
  assert.equal(result.outputText, '{"suitable":[]}')
})
