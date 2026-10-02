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
import { createOriginalAuthorityFixture, installOriginalAuthorityEnvironment } from '../original-authority.test-support.js'

installOriginalAuthorityEnvironment()

const ORGANIZATION_ID = '00000000-0000-4000-8000-000000000001'
const TEAM_ID = '00000000-0000-4000-8000-000000000002'
const USER_ID = '00000000-0000-4000-8000-000000000003'
const AGENT_ID = '00000000-0000-4000-8000-000000000004'
const RUN_ID = '00000000-0000-4000-8000-000000000005'
const TASK_ID = '00000000-0000-4000-8000-000000000006'
const THREAD_ID = '00000000-0000-4000-8000-000000000007'
const PROJECT_ID = '00000000-0000-4000-8000-000000000008'

const originalAuthority = () => createOriginalAuthorityFixture({
  organizationId: ORGANIZATION_ID,
  principalId: USER_ID,
  teamId: TEAM_ID,
})

const deps = {
  prisma: { run: { findUnique: async () => ({ delegationRootRunId: null }) } },
} as unknown as ExecutionDependencies
const payload = {
  actorContext: {
    actionContext: { channelId: '00000000-0000-4000-8000-000000000009', taskId: TASK_ID,
      teamId: TEAM_ID, threadId: THREAD_ID },
    actor: { actorId: USER_ID, actorType: 'user' },
    tenant: { organizationId: ORGANIZATION_ID, projectId: PROJECT_ID, teamId: TEAM_ID },
  },
} as unknown as RunExecuteJobPayload
const context = {
  agent: {
    agentKind: 'shared', effort: 'low', executionMode: 'inference', id: AGENT_ID,
    model: 'only-local', name: 'A', parentAgentId: null, provider: 'local/ollama', systemPrompt: null,
  },
  channel: { organizationId: ORGANIZATION_ID, teamId: TEAM_ID },
  run: { createdAt: new Date(), id: RUN_ID, replyPlacement: null, threadId: THREAD_ID },
  task: { id: TASK_ID },
} as unknown as RunContext

test('review labels and format diagnostics reach the first durable metering write', async (t) => {
  const { createMockLlmServer, parseScenario } = await import('@nessie/mock-llm')
  const scenario = parseScenario({ name: 'review-metering', turns: [{ text: 'Main answer.' }],
    utility: { text: '{"verdict":"allow","reason":"Routine review."}' } })
  const server = await createMockLlmServer({ scenario })
  t.after(() => server.close())
  for (const [key, value] of Object.entries({ NESSIE_MODEL_PROVIDER: 'openai',
    NESSIE_MODEL_API_KEY: 'mock-token', OPENAI_API_KEY: 'mock-token', NESSIE_MODEL_BASE_URL: `${server.url}/v1` })) {
    const previous = process.env[key]
    process.env[key] = value
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous })
  }
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    assert.ok(url.startsWith(`${server.url}/`), 'inference must stay on the mock provider')
    return originalFetch(input, init)
  }
  t.after(() => { globalThis.fetch = originalFetch })
  // Production captures configuration on import; bind it to this test server first.
  const { createRunInference } = await import('./run-inference.js')
  type Row = { inferenceInvocationId: string; totalTokens: number; metadata: Record<string, unknown> }
  const ledger = new Map<string, Row>()
  const prisma = {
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
  const authority = await originalAuthority()
  await authority.run(async () => {
  await reviewFollowUp(inference.runUtility, messages, 'Disk: 1 TB.', sink)
  const first = ledger.get(sink[0]!.invocationId)!
  assert.equal(first.metadata.utilityPurpose, 'follow_up_review')
  assert.equal(first.metadata.completionReviewAttempt, 1)
  assert.equal(first.metadata.completionReviewFormat, undefined)
  assert.equal(first.totalTokens, 30)
  assert.equal(first.metadata.stageId, 'direct', 'provider metadata survives the added tags')
  for (const [text, format] of [['invalid json', 'invalid_json'], ['{}', 'invalid_schema']]) {
    scenario.completionReview = { text: text!, latencyMs: 0, usage: { inputTokens: 20, outputTokens: 10 } }
    await assert.rejects(reviewFollowUp(inference.runUtility, messages, 'Disk: 1 TB.', sink, null,
      { malformedOutput: 'previous invalid review' }), CompletionReviewFormatError)
    const recorded = ledger.get(sink.at(-1)!.invocationId)!
    assert.equal(recorded.metadata.utilityPurpose, 'follow_up_review')
    assert.equal(recorded.metadata.completionReviewAttempt, 2)
    assert.equal(recorded.metadata.completionReviewFormat, format)
    assert.ok(!JSON.stringify(recorded.metadata).includes('previous invalid review'))
  }
  const action = await reviewProposedToolAction(inference.runUtility, { toolName: 'disk', args: {} })
  assert.equal(action.verdict, 'allow')
  assert.equal(ledger.get(action.invocations[0]!.invocationId)?.metadata.utilityPurpose, 'reviewer')
  assert.equal(ledger.size, 4, 'every review is metered before terminal persistence')
  await persistInvocationLedgerEvents(prisma, {
    actorContext: payload.actorContext, agentId: context.agent.id, runId: context.run.id,
    invocations: [...sink, ...action.invocations],
  })
  assert.equal(ledger.size, 4, 'terminal persistence remains idempotent')
  assert.deepEqual(ledger.get(sink[0]!.invocationId), first)
  })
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

  const authority = await originalAuthority()
  await authority.run(() => assert.rejects(
    inference.runMain([coverProviderInputComponent(
      { content: 'No cloud fallback.', role: 'user' }, 'direct_prompt',
    )], []),
    /secure storage/,
  ))
})
