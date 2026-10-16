import assert from 'node:assert/strict'
import test from 'node:test'
import { EventEmitter } from 'node:events'
import { RequestLedger, safeRequestUrl } from '../e2e/interface-performance/harness/request-ledger.mjs'
import { compareResults, distribution } from '../e2e/interface-performance/harness/statistics.mjs'
import { validateScenario } from '../e2e/interface-performance/harness/fixture-contract.mjs'
import { createDatabaseMeasurement } from '../e2e/interface-performance/harness/database-measurement.mjs'
import { measureScenario } from '../e2e/interface-performance/harness/browser-measurement.mjs'
import { KnowledgeSpaceResponseSchema } from '@nessie/schemas'
import { installBaselineFixture, spaceId } from '../e2e/interface-performance/scenarios/perf-00/baseline-fixture.mjs'

const request = () => ({ url: () => 'http://localhost/api/threads/activity?limit=25&token=secret',
  method: () => 'GET', resourceType: () => 'fetch', failure: () => ({ errorText: 'net::ERR_ABORTED' }) })

test('request attempts retain repeated and canceled reads', () => {
  let now = 0
  const ledger = new RequestLedger(() => now)
  const first = request()
  const duplicate = request()
  ledger.start(first)
  now = 10
  ledger.start(duplicate)
  ledger.fail(duplicate)
  now = 25
  ledger.finish(first, { decodedBytes: 42, responseBodyBytes: 30 })
  assert.deepEqual(ledger.summary(), { attempted: 2, completed: 1, failed: 1, pending: 0,
    decodedBytes: 42, responseBodyBytes: 30, unknownByteResponses: 0, repeatedAttempts: 1 })
  assert.equal(ledger.records[1].failure, 'net::ERR_ABORTED')
  assert.equal(JSON.stringify(ledger.records).includes('secret'), false)
})

test('unknown bytes stay explicit and pagination credentials are not recorded', () => {
  const ledger = new RequestLedger(() => 0)
  const read = request()
  ledger.start(read)
  ledger.finish(read)
  assert.equal(ledger.summary().unknownByteResponses, 1)
  assert.equal(safeRequestUrl('https://example.test/api/x?cursor=opaque-secret&limit=20'), '/api/x?limit=20')
})

test('distribution uses all samples and nearest-rank p95', () => {
  assert.deepEqual(distribution(Array.from({ length: 30 }, (_, index) => index + 1)),
    { n: 30, median: 15.5, p95: 29, min: 1, max: 30 })
  assert.equal(distribution([]).median, null)
})

test('the comparison flags a tail-only regression and a newly blocking task', () => {
  const summary = (p95: number, task: number) => ({ 'cold/desktop/standard': {
    readyMs: { n: 30, median: 1000, p95 }, decodedBytes: { median: 100 }, longestTaskMs: { p95: task },
  } })
  const comparison = compareResults({ summary: summary(1000, 40) }, { summary: summary(1100, 60) })
  assert.equal(comparison['cold/desktop/standard'].medianChangeMs, 0)
  assert.equal(comparison['cold/desktop/standard'].regressionNeedsInvestigation, true)
  assert.equal(comparison['cold/desktop/standard'].newLongTask, true)
})

test('scenario contract requires an explicit proof boundary and readiness action', () => {
  assert.throws(() => validateScenario({ id: 'perf-01-cold', ticket: 'PERF-01' }), /fixtureMode/)
  assert.throws(() => validateScenario({ id: 'perf-01-cold', ticket: 'PERF-01', fixtureMode: 'mock-http' }), /prepare/)
})

test('request completion uses the event boundary while byte decoding finishes later', async () => {
  let now = 0
  let resolveBody: (value: Buffer) => void
  const body = new Promise<Buffer>((resolve) => { resolveBody = resolve })
  const read = { ...request(), response: async () => ({ status: () => 200, body: () => body }),
    sizes: async () => ({ responseBodySize: -4 }) }
  const page = new EventEmitter()
  const ledger = new RequestLedger(() => now)
  const detach = ledger.attach(page)
  page.emit('request', read)
  now = 10
  page.emit('requestfinished', read)
  now = 100
  resolveBody!(Buffer.from('decoded'))
  await detach()
  assert.equal(ledger.records[0].endedMs, 10)
  assert.equal(ledger.records[0].responseBodyBytes, null)
  assert.equal(ledger.summary(5).pending, 1)
  assert.equal(ledger.summary(20).completed, 1)
})

test('query-log drain counts delayed relation events and reserves overlap before the first await', async () => {
  let listener: (event: { query: string; duration: number }) => void
  const client = {
    $on: (_name: string, callback: typeof listener) => { listener = callback },
    $queryRawUnsafe: async (query: string) => {
      queueMicrotask(() => listener({ query, duration: 0 }))
      return []
    },
  }
  const measurement = createDatabaseMeasurement(client)
  const first = measurement.measure(async () => {
    queueMicrotask(() => listener({ query: 'SELECT relation WHERE id=$1', duration: 2 }))
    return ['synthetic-row']
  })
  await assert.rejects(measurement.measure(async () => []), /cannot overlap/)
  const result = await first
  assert.equal(result.measurement.queryCount, 1)
  assert.equal(result.measurement.queryDurationMs, 2)
  assert.deepEqual(result.value, ['synthetic-row'])
  assert.equal(JSON.stringify(result.measurement).includes('SELECT'), false)
})

test('a rejected marker releases measurement ownership and removes the pending drain', async () => {
  let rejectOnce = true
  let listener: (event: { query: string; duration: number }) => void
  const client = {
    $on: (_name: string, callback: typeof listener) => { listener = callback },
    $queryRawUnsafe: async (query: string) => {
      if (rejectOnce) { rejectOnce = false; throw new Error('marker unavailable') }
      queueMicrotask(() => listener({ query, duration: 0 }))
      return []
    },
  }
  const measurement = createDatabaseMeasurement(client)
  await assert.rejects(measurement.measure(async () => []), /marker unavailable/)
  assert.equal((await measurement.measure(async () => [])).measurement.queryCount, 0)
})

test('the controlled Documents space satisfies the actual public response schema', async () => {
  let respond: (route: unknown, request: unknown) => Promise<unknown>
  const context = { addInitScript: async () => {}, routeWebSocket: async () => {},
    route: async (_pattern: string, handler: typeof respond) => { respond = handler } }
  await installBaselineFixture(context)
  let data: unknown
  const request = { url: () => `http://localhost/api/knowledge-base/spaces/${spaceId}`, method: () => 'GET' }
  await respond!({ request: () => request, fulfill: async (result: { json: { data: unknown } }) => {
    data = result.json.data
  } }, request)
  assert.equal(KnowledgeSpaceResponseSchema.parse(data).id, spaceId)
})

test('repeated warm measurements retire socket observers and count each frame once', async () => {
  const page = Object.assign(new EventEmitter(), {
    evaluate: async (_callback: unknown, boundary?: unknown) => boundary ? [] : { timeOrigin: 0, now: 0 },
    waitForTimeout: async () => {},
  })
  let detached = 0
  const context = { newCDPSession: async () => Object.assign(new EventEmitter(), {
    send: async () => ({ metrics: [{ name: 'TaskDuration', value: 0 }, { name: 'ScriptDuration', value: 0 }] }),
    detach: async () => { detached += 1 },
  }) }
  for (let index = 0; index < 35; index += 1) {
    const socket = new EventEmitter()
    const result = await measureScenario({ page, context, fixture: {}, baseURL: 'http://fixture',
      profile: 'standard', viewport: 'desktop', scenario: { settleMs: 0, run: async () => {
        page.emit('websocket', socket)
        socket.emit('framesent', { payload: 'a' })
        socket.emit('framereceived', { payload: '👍' })
      } } })
    assert.deepEqual(result.traffic, { websocketSent: 1, websocketReceived: 1,
      websocketBytes: 5, eventSourceMessages: 0 })
    assert.equal(page.listenerCount('websocket'), 0)
    assert.equal(socket.listenerCount('framesent'), 0)
    assert.equal(socket.listenerCount('framereceived'), 0)
  }
  assert.equal(detached, 35)
})
