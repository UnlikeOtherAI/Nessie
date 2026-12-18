import test from 'node:test'
import assert from 'node:assert/strict'
import { inspectProgress, TICKET_WRITER_QUIET_MS } from '../workflow-progress-read.js'

const monitor = { id: 'm', type: 'monitor_progress' as const, watches: ['session'], title: 'Observer',
  tailMessages: 3, intervalSeconds: 60, maxCharsPerMessage: 100 }
const previous = { afterPosition: 500000, checkedAt: new Date(1000), concern: null }
const input = { monitor, latest: 500000, updatedAt: new Date(0).toISOString(), previous,
  now: 1000 + TICKET_WRITER_QUIET_MS, read: async () => assert.fail('unexpected timeline read') }

test('busy, new, short, repeated, delayed and out-of-order observations never read the tail', async () => {
  const moved = { afterPosition: input.latest, concern: null }
  assert.deepEqual(await inspectProgress({ ...input, previous: undefined }), moved)
  assert.deepEqual(await inspectProgress({ ...input, latest: input.latest + 1 }), { ...moved, afterPosition: 500001 })
  assert.deepEqual(await inspectProgress({ ...input, updatedAt: new Date(2000).toISOString() }), moved)
  assert.equal(await inspectProgress({ ...input, now: input.now - 1 }), null)
  assert.equal(await inspectProgress({ ...input, previous: { ...previous, concern: 'stall' } }), null)
  assert.equal(await inspectProgress({ ...input, monitor: { ...monitor, intervalSeconds: 3600 } }), null)
  assert.equal(await inspectProgress({ ...input, latest: 400 }), null)
  assert.equal(await inspectProgress({ ...input, monitor: { ...monitor, afterPosition: 500001 } }), null)
  await assert.rejects(inspectProgress({ ...input, monitor: { ...monitor, tailMessages: 6 } }))
})

test('one bounded confirmation distinguishes a quiet writer from an in-place update', async () => {
  for (const changed of [true, false]) {
    let reads = 0
    const result = await inspectProgress({ ...input, read: async (query, chars) => {
      assert.deepEqual(query, { limit: 3, afterPosition: 499997 })
      assert.equal(chars, 100)
      reads++
      const updatedAt = new Date(changed ? 4000 : 500).toISOString()
      return { nextPosition: 500000, items: [{ position: 500000, updatedAt }] }
    } })
    assert.equal(result?.concern, changed ? null : 'stall')
    assert.equal(reads, 1)
  }
})
