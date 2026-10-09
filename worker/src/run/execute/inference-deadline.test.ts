import assert from 'node:assert/strict'
import test from 'node:test'
import { createInferenceDeadline } from './inference-deadline.js'

test('a 30-day wall deadline rearms without an immediate overflow abort', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 })
  const duration = 30 * 24 * 60 * 60 * 1000
  const deadline = createInferenceDeadline(duration)
  t.after(deadline.dispose)
  t.mock.timers.tick(1)
  assert.equal(deadline.signal.aborted, false)
  t.mock.timers.tick(2_147_483_647)
  assert.equal(deadline.signal.aborted, false)
  t.mock.timers.tick(duration - 2_147_483_648)
  assert.equal(deadline.signal.aborted, true)
  assert.equal((deadline.signal.reason as DOMException).name, 'TimeoutError')
})

test('deadline disposal cancels its timer after successful or failed work', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 })
  const deadline = createInferenceDeadline(100)
  deadline.dispose()
  t.mock.timers.tick(1000)
  assert.equal(deadline.signal.aborted, false)
})
