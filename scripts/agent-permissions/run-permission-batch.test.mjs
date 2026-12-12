import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runPermissionBatch } from './run-permission-batch.mjs'

test('duplicate keys are rejected before any case starts', async () => {
  let started = 0
  await assert.rejects(runPermissionBatch([{ key: 'one' }, { key: 'one' }], {
    execute() { started++ },
  }), /unique/)
  assert.equal(started, 0)
})

test('free slots take new work, retain plan order and record failures', async () => {
  const waiting = new Map()
  const cases = ['first', 'second', 'third', 'fourth'].map((key) => ({ key }))
  const running = runPermissionBatch(cases, {
    concurrency: 2,
    execute({ key }) {
      return new Promise((resolve, reject) => waiting.set(key, { resolve, reject }))
    },
  })
  assert.deepEqual([...waiting.keys()], ['first', 'second'])
  waiting.get('second').reject(new Error('fixture failed'))
  await Promise.resolve()
  assert.ok(waiting.has('third'))
  waiting.get('third').resolve('receipt-3')
  await Promise.resolve()
  waiting.get('fourth').resolve('receipt-4')
  waiting.get('first').resolve('receipt-1')
  const result = await running
  assert.equal(result.peakInFlight, 2)
  assert.equal(result.passed, 3)
  assert.equal(result.failed, 1)
  assert.deepEqual(result.cases.map(({ key }) => key), cases.map(({ key }) => key))
  assert.match(result.cases[1].error, /fixture failed/)
  assert.equal(result.cases[2].observation, 'receipt-3')
  assert.ok(result.cases.every(({ startMs, endMs }) => startMs >= 0 && endMs >= startMs))
})
