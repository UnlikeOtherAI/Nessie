import assert from 'node:assert/strict'
import test, { beforeEach as beforeInferenceTest, type TestContext } from 'node:test'
import type { ExecutionDependencies } from '../run/execute/types.js'
import { routeInferenceTo } from '../run/inference-transport.fixture.js'
import { createTaskSetStallGuard, TASK_SET_STALLED_STEPS } from './progress.js'
import { TaskSetBlocked } from './state.js'

// Provider requests travel on the inference transport; this file stands its
// fake provider in for `globalThis.fetch`.
beforeInferenceTest(routeInferenceTo(() => globalThis.fetch))

const dbTest = process.env.DATABASE_URL ? test : test.skip

test('only steps that add nothing block an item, however many steps it takes', () => {
  const note = createTaskSetStallGuard()
  for (let step = 0; step < 500; step += 1) note([`search ${step}`])
  // Repeats of what was already seen change nothing; one new step starts the wait again.
  for (let repeat = 1; repeat < TASK_SET_STALLED_STEPS; repeat += 1) note(['search 1'])
  note(['search 500'])
  for (let repeat = 1; repeat < TASK_SET_STALLED_STEPS; repeat += 1) note([])
  assert.throws(() => note(['search 2']),
    (error: unknown) => error instanceof TaskSetBlocked && error.reason === 'processor_no_progress')
})

const lookup = (index: number) => ({
  toolCalls: [{ toolCallId: `call-${index}`, toolName: 'tool_catalog', arguments: { query: `zdroj ${index}` } }],
})

dbTest('a cut-off answer is continued past forty steps, and a repeating item blocks', async (t) => {
  const { createMockLlmServer, parseScenario } = await import('@nessie/mock-llm')
  const long = await createMockLlmServer({ scenario: parseScenario({ name: 'task-set-long', turns: [
    { text: 'První část, ', finishReason: 'length' },
    ...Array.from({ length: 40 }, (_, index) => lookup(index)),
    { text: 'druhá část.' },
  ] }) })
  const repeating = await createMockLlmServer({ scenario: parseScenario({
    name: 'task-set-repeating', turns: Array.from({ length: 12 }, () => lookup(1)),
  }) })
  t.after(async () => { await long.close(); await repeating.close() })
  for (const [key, value] of Object.entries({ NESSIE_MODEL_PROVIDER: 'openai', NESSIE_MODEL_API_KEY: 'mock-token',
    OPENAI_API_KEY: 'mock-token', NESSIE_MODEL_BASE_URL: `${long.url}/v1` })) {
    const previous = process.env[key]
    process.env[key] = value
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous })
  }
  // The production inference factory captures its address at module load, so the wire picks the server.
  let server = long
  const outputCaps: unknown[] = []
  const fetch = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    assert.ok(url.startsWith(long.url), 'processor tests must never contact a real provider')
    if (typeof init?.body === 'string') {
      const body = JSON.parse(init.body) as { max_tokens?: number; max_completion_tokens?: number }
      outputCaps.push(body.max_tokens ?? body.max_completion_tokens)
    }
    return fetch(url.replace(long.url, server.url), init)
  }
  t.after(() => { globalThis.fetch = fetch })
  const { executeTaskSet } = await import('./execute.js')
  const { seedCompletedTaskSetStart, taskSetFinalizationFixture } = await import('./finalization-fixture.js')
  const fixture = async (context: TestContext) => {
    const f = await taskSetFinalizationFixture(context, 0)
    const configured = await f.prisma.taskSet.update({ where: { id: f.set.id }, data: {
      processor: { provider: 'openai', model: 'mock-model' },
      processorPin: { kind: 'ledger', provider: 'openai', model: 'mock-model' },
      totalItems: 1, nextSequence: 1,
    } })
    await seedCompletedTaskSetStart(f.prisma, configured, f.origin.tenant.teamId)
    const item = await f.prisma.taskSetItem.create({ data: {
      taskSetId: f.set.id, sequence: 1, clientKey: 'one', prompt: 'napiš to cele', input: {}, disclosure: f.disclosure,
    } })
    // Nothing a processor writes reaches a conversation's live lane.
    const unused = new Proxy({}, { get: () => { throw new Error('Unexpected secondary service') } })
    const deps = { ...f.deps, modelClient: unused, queueProvider: unused,
      realtimeTransport: unused, searchConfig: unused } as typeof f.deps & ExecutionDependencies
    return { ...f, item, deps }
  }

  const f = await fixture(t)
  await executeTaskSet(f.deps, f.set.id)
  const done = await f.prisma.taskSetItem.findUniqueOrThrow({ where: { id: f.item.id } })
  assert.equal(done.status, 'completed', done.reason ?? 'the item must complete')
  assert.equal(done.result, 'První část, druhá část.')
  assert.equal(long.stats().requests, 42)
  assert.ok(outputCaps.every((cap) => cap === undefined), 'no output ceiling of the task set\'s own is sent')

  await t.test('the same step again and again blocks the item as stuck', async (context) => {
    server = repeating
    const stuck = await fixture(context)
    await executeTaskSet(stuck.deps, stuck.set.id)
    const blocked = await stuck.prisma.taskSet.findUniqueOrThrow({ where: { id: stuck.set.id } })
    assert.equal(blocked.reason, 'processor_no_progress')
    assert.equal(repeating.stats().requests, 1 + TASK_SET_STALLED_STEPS)
  })
})
