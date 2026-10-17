import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '@nessie/config'
import { initialGoalBudget, type GoalBudgetState } from '@nessie/team-admin'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { ExecutionDependencies, RunContext } from './types.js'
import type { ThinkingRecorder } from './thinking-recorder.js'
import { beforeEach as beforeInferenceTest } from 'node:test'
import { routeInferenceTo } from '../inference-transport.fixture.js'

// Provider requests travel on the inference transport; this file stands its
// fake provider in for `globalThis.fetch`.
beforeInferenceTest(routeInferenceTo(() => globalThis.fetch))

test('a worker beyond sibling effort targets charges actual provider time', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 9, 7) })
  for (const [key, value] of Object.entries({ NESSIE_MODEL_PROVIDER: 'openai',
    NESSIE_MODEL_API_KEY: 'fixture', OPENAI_API_KEY: 'fixture',
    NESSIE_MODEL_BASE_URL: 'https://inference.fixture.invalid/v1' })) {
    const previous = process.env[key]
    process.env[key] = value
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous })
  }
  const { createRunInference } = await import('./run-inference.js')
  let budget = initialGoalBudget({ maxTokens: 500_000, maxCalls: 1000, maxToolCalls: 2000,
    maxActiveMs: 70_000, maxWallMs: 2_700_000 })
  budget.reservations.push({ invocationId: 'sibling', state: 'reserved', tokens: 0,
    calls: 0, toolCalls: 1, activeMs: 70_000 })
  const root = () => ({ id: 'run', createdAt: new Date(), status: 'running',
    goalOwnerKind: null, goalOwnerId: null, goalBudgetState: budget })
  const tx = { $executeRaw: async () => 1, run: {
    findUniqueOrThrow: async () => root(),
    update: async ({ data }: { data: { goalBudgetState?: GoalBudgetState; inferenceAllowanceDenial?: unknown } }) => {
      if (data.goalBudgetState !== undefined) budget = data.goalBudgetState
      return root()
    },
  } }
  let waits = 0
  let requests = 0
  const prisma = {
    $transaction: async (work: (transaction: typeof tx) => Promise<unknown>) => {
      try { return await work(tx) } catch (error) {
        assert.equal((error as { code: string }).code, 'GOAL_CAPACITY_HELD')
        assert.equal(requests, 0, 'held capacity cannot dispatch a provider request')
        waits++
        t.mock.timers.setTime(Date.now() + 45_000)
        Object.assign(budget.reservations[0]!, { state: 'confirmed', activeMs: 0 })
        throw error
      }
    },
    $queryRaw: async () => [], run: { findUnique: async () => ({ delegationRootRunId: null }) },
    inferenceProvider: { findFirst: async () => null }, modelPricingProfile: { findMany: async () => [] },
    budgetReservation: { deleteMany: async () => ({ count: 0 }) },
    tokenLedgerEvent: { createMany: async () => ({ count: 1 }) },
  } as unknown as ExecutionDependencies['prisma']
  const originalFetch = globalThis.fetch
  t.after(() => { globalThis.fetch = originalFetch })
  globalThis.fetch = async (url) => {
    assert.equal(String(url), 'https://inference.fixture.invalid/v1/chat/completions')
    assert.equal(budget.reservations.at(-1)?.state, 'reserved')
    requests++
    t.mock.timers.setTime(Date.now() + 20_000)
    return Response.json({ id: 'fixture', model: 'mock-model', choices: [
      { index: 0, message: { role: 'assistant', content: 'Completed.' }, finish_reason: 'stop' },
    ], usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } })
  }
  const payload = { actorContext: { actionContext: { requestId: 'fixture' },
    actor: { actorId: 'person', actorType: 'user' },
    tenant: { organizationId: 'org', projectId: 'project', teamId: 'team' },
  } } as unknown as RunExecuteJobPayload
  const context = { agent: { id: 'agent', agentKind: 'shared', effort: 'low',
    model: 'mock-model', provider: 'openai', parentAgentId: null }, channel: { organizationId: 'org' },
  run: { id: 'run', createdAt: new Date(), threadId: 'thread', replyPlacement: null }, task: { id: 'task' },
  } as unknown as RunContext
  const inference = createRunInference({ prisma, modelConfig: loadConfig().model } as ExecutionDependencies,
    payload, context, {
    budgetModelOverride: null, subscription: null, utilityModel: null, thinkingRecorder: {} as ThinkingRecorder,
  })
  const messages = [{ role: 'user' as const, content: 'Complete the assigned work.' }]
  await inference.runWorker(messages, [])
  assert.equal(waits, 0)
  assert.equal(budget.reservations.at(-1)?.activeMs, 20_000, 'sibling waiting is wall time, not provider time')
  assert.equal(budget.reservations.at(-1)?.state, 'confirmed', 'observed in-budget usage must remain confirmed')
  await inference.runWorker(messages, [])
  assert.equal(requests, 2, 'the same root can admit the next provider turn')
  assert.equal(budget.reservations.at(-1)?.state, 'confirmed')
})
