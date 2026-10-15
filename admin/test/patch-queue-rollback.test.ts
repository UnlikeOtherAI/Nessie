import assert from 'node:assert/strict'
import test from 'node:test'
import { pendingPatchQueue } from '../src/hooks/usePatchQueue'

test('a failed in-flight patch exposes every discarded optimistic field for rollback', () => {
  const queue = pendingPatchQueue<{ mail?: boolean; sms?: boolean; calls?: boolean }>()
  assert.equal(queue.add({ mail: true }), true)
  const failed = queue.next()
  assert.equal(queue.add({ sms: true }), false)
  assert.equal(queue.add({ mail: false, calls: true }), false)
  const discarded = queue.clear()
  assert.deepEqual({ ...failed, ...discarded }, { mail: false, sms: true, calls: true })
  assert.equal(queue.next(), null)
  assert.equal(queue.add({ sms: false }), true, 'failure must release the lane for a fresh retry')
  assert.deepEqual(queue.next(), { sms: false })
})
