import assert from 'node:assert/strict'
import test from 'node:test'
import { pendingPatchQueue } from '../src/hooks/usePatchQueue'

test('a failed in-flight patch exposes every discarded optimistic field for rollback', () => {
  const queue = pendingPatchQueue<{ mail?: boolean; sms?: boolean; calls?: boolean }>()
  assert.equal(queue.add({ mail: true }), true)
  queue.next()
  assert.equal(queue.add({ sms: true }), false)
  assert.equal(queue.add({ mail: false, calls: true }), false)
  assert.deepEqual(queue.refused(), { mail: false, sms: true, calls: true })
  assert.equal(queue.next(), null)
  assert.equal(queue.add({ sms: false }), true, 'failure must release the lane for a fresh retry')
  assert.deepEqual(queue.next(), { sms: false })
})

test('a refused move retries only the move after an assignment succeeded', () => {
  const queue = pendingPatchQueue<{ assignee?: string; column?: string }>()
  queue.add({ assignee: 'CTO', column: 'Review' })
  const sent = queue.next()
  queue.saved('assignee')
  assert.deepEqual(sent, { assignee: 'CTO', column: 'Review' })
  assert.deepEqual(queue.refused(), { column: 'Review' })
})

test('an explicit new choice queued after a successful field is still retryable', () => {
  const queue = pendingPatchQueue<{ assignee?: string; column?: string }>()
  queue.add({ assignee: 'CTO', column: 'Review' })
  queue.next()
  queue.add({ assignee: 'Reviewer' })
  queue.saved('assignee')
  assert.deepEqual(queue.refused(), { assignee: 'Reviewer', column: 'Review' })
})
