import assert from 'node:assert/strict'
import test from 'node:test'
import { RequestLedger, safeRequestUrl } from '../e2e/interface-performance/harness/request-ledger.mjs'
import { distribution } from '../e2e/interface-performance/harness/statistics.mjs'
import { validateScenario } from '../e2e/interface-performance/harness/fixture-contract.mjs'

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

test('scenario contract requires an explicit proof boundary and readiness action', () => {
  assert.throws(() => validateScenario({ id: 'perf-01-cold', ticket: 'PERF-01' }), /fixtureMode/)
  assert.throws(() => validateScenario({ id: 'perf-01-cold', ticket: 'PERF-01', fixtureMode: 'mock-http' }), /prepare/)
})
