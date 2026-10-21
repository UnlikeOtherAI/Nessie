import assert from 'node:assert/strict'
import test from 'node:test'
import { inspectWithTransientRetry } from './inspect.mjs'

test('retries a known transient inspection error until the page settles', async () => {
  let calls = 0
  const result = await inspectWithTransientRetry(async () => {
    calls += 1
    return calls < 3
      ? { status: 'failed', error: 'page_transition_pending' }
      : { status: 'ok', value: { controls: [] } }
  })
  assert.equal(calls, 3)
  assert.equal(result.status, 'ok')
})

test('retries transient errors inside an inspection receipt', async () => {
  let calls = 0
  const receipt = await inspectWithTransientRetry(async () => {
    calls += 1
    return { snapshot: calls < 2 ? { status: 'failed', error: 'stale_capabilities' }
      : { status: 'observed', value: { controls: [] } }, inventory: { supported: [] } }
  })
  assert.equal(calls, 2)
  assert.equal(receipt.snapshot.status, 'observed')
  assert.deepEqual(receipt.inventory.supported, [])
})

test('does not retry cancellation or an unknown inspection error', async () => {
  for (const error of ['cancelled', 'unexpected']) {
    let calls = 0
    const result = await inspectWithTransientRetry(async () => {
      calls += 1
      return { status: 'failed', error }
    })
    assert.equal(calls, 1)
    assert.equal(result.error, error)
  }
})

test('returns the last transient result at the bounded deadline', async () => {
  let calls = 0
  const result = await inspectWithTransientRetry(async () => {
    calls += 1
    return { status: 'failed', error: 'stale_page', attempt: calls }
  }, { timeoutMs: 60 })
  assert(result.attempt > 1)
  assert.equal(result.attempt, calls)
  assert.equal(result.error, 'stale_page')
})
