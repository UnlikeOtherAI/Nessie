import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { initNodeErrorReporting, resetNodeErrorReportingForTest } from '@nessie/error-reporting/node'
import { PgQueueProvider } from '../src/queue.js'

test('queue settlement reports rejected writes and unexpected dead letters without job data', async (t) => {
  resetNodeErrorReportingForTest()
  t.after(resetNodeErrorReportingForTest)
  const events: Array<{ tags?: Record<string, unknown> }> = []
  initNodeErrorReporting({ dsn: undefined, component: 'test', surface: 'worker', onEvent: (e) => events.push(e) })
  const privateData = 'private@example.test'
  const writeFailure = new Error(`Database could not settle job ${privateData}`)
  const query = t.mock.fn(async () => ({ rowCount: 1, rows: [{ status: 'dead' }] }))
  query.mock.mockImplementationOnce(async () => { throw writeFailure }, 0)
  query.mock.mockImplementationOnce(async () => { throw writeFailure }, 1)
  const pool = { query } as unknown as Pool
  const claim = { attempt: 1, id: privateData, topic: privateData }
  const queue = new PgQueueProvider(pool)

  await assert.rejects(queue.acknowledge(claim), writeFailure)
  await assert.rejects(queue.nack(claim, privateData), writeFailure)
  assert.equal(await queue.nack(claim, privateData, { reportDeadLetter: false }), true)
  assert.equal(await queue.nack(claim, privateData), true)
  assert.deepEqual(events.map((event) => event.tags?.fault_code), ['ack_failed', 'nack_failed', 'job_dead_lettered'])
  assert.equal(JSON.stringify(events).includes(privateData), false)
})

test('a refused settle reports a failed lookup without diagnosing deletion', async (t) => {
  resetNodeErrorReportingForTest()
  t.after(resetNodeErrorReportingForTest)
  const faultCodes: unknown[] = []
  initNodeErrorReporting({
    dsn: undefined, component: 'test', surface: 'worker', onEvent: (event) => faultCodes.push(event.tags?.fault_code),
  })
  const query = t.mock.fn(async () => ({ rowCount: 0, rows: [] }))
  query.mock.mockImplementationOnce(async () => { throw new Error('read failed') }, 1)
  const log = t.mock.method(console, 'error', () => undefined)
  const queue = new PgQueueProvider({ query } as unknown as Pool)

  assert.equal(await queue.acknowledge({ attempt: 1, id: 'example', topic: 'run.execute' }), false)
  assert.deepEqual(faultCodes, ['settlement_lookup_failed'])
  assert.match(String(log.mock.calls[0]?.arguments[0]), /Could not look up/)
})
