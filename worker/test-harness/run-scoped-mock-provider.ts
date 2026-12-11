import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import type { TestContext } from 'node:test'
import { createMockLlmServer, type MockScenario } from '@nessie/mock-llm'
import type { ProviderMessage } from '@nessie/runtime'

const runHeader = 'x-nessie-fixture-run-id'
type RunScenario = MockScenario | ((messages: readonly ProviderMessage[]) => MockScenario)
type Lane = { runId: string; scenario: RunScenario; wire: ProviderMessage[][]; afterFirstTurn?: () => Promise<void> }
type Fetch = (url: string, init: RequestInit) => Promise<Response>

/** Stamp only this fixture's real loopback inference requests. The header
 * identifies the queue run without changing its messages or authority. */
export async function startRunScopedMockProvider(t: TestContext, base: MockScenario, observerOrigin?: string) {
  assert.equal(Reflect.get(globalThis, Symbol.for('nessie.test.loopbackOnly')), true)
  const active = new Map<string, Lane>()
  const current = new AsyncLocalStorage<Lane>()
  const mock = await createMockLlmServer({
    scenario: base,
    mainScenarioResolver: ({ messages, isMain, fixtureRunId }) => {
      if (!isMain) return base
      const lane = fixtureRunId ? active.get(fixtureRunId) : undefined
      assert.ok(lane, 'No active queue run matches the scripted provider request')
      lane.wire.push([...messages])
      return typeof lane.scenario === 'function' ? lane.scenario(messages) : lane.scenario
    },
  })
  t.after(() => mock.close())
  // Resolve the same built module that the real OpenAI connector already uses.
  // Global fetch is a different transport and would miss the request.
  const transportModule = new URL('inference/inference-transport.js', import.meta.resolve('@nessie/runtime')).href
  const { inferenceTransport } = await import(transportModule) as { inferenceTransport: { fetch: Fetch } }
  const original = inferenceTransport.fetch
  if (observerOrigin) {
    const observer = new URL(observerOrigin)
    assert.ok(observer.protocol === 'http:' && observer.hostname === '127.0.0.1' && observer.port
      && observer.origin === observerOrigin)
  }
  const endpoint = (observerOrigin ?? mock.url) + '/v1/chat/completions'
  t.mock.method(inferenceTransport, 'fetch', (url: string, init: RequestInit) => {
    if (url !== endpoint) return original(url, init)
    const lane = current.getStore()
    if (!lane) return original(url, init)
    const headers = new Headers(init.headers)
    headers.set(runHeader, lane.runId)
    const response = original(url, { ...init, headers })
    if (!lane.afterFirstTurn) return response
    return response.then(async result => {
      if (lane.wire.length && lane.afterFirstTurn) {
        const deliver = lane.afterFirstTurn
        delete lane.afterFirstTurn
        await deliver()
      }
      return result
    })
  })
  return {
    url: mock.url,
    async withRun<T>(runId: string, scenario: RunScenario, execute: () => Promise<T>, afterFirstTurn?: () => Promise<void>) {
      assert.ok(!active.has(runId), 'A concurrent claim is already using this run')
      const lane: Lane = { runId, scenario, wire: [], afterFirstTurn }
      active.set(runId, lane)
      try {
        const result = await current.run(lane, execute)
        return { result, wire: lane.wire }
      } finally {
        active.delete(runId)
      }
    },
  }
}
