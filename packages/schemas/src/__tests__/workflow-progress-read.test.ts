import test from 'node:test'
import assert from 'node:assert/strict'
import { inspectProgress } from '../workflow-progress-read.js'

test('monitor progress requests one delta, never replays the log, and bounds the model input', async () => {
  const monitor = { id: 'm', type: 'monitor_progress' as const, watches: ['session'], title: 'Observer',
    tailMessages: 3, intervalSeconds: 60, maxCharsPerMessage: 100 }
  let reads = 0
  const input = {
    monitor, latest: 500000, afterPosition: 22,
    read: async (query: { limit: number; afterPosition: number }, chars: number) => {
      assert.deepEqual(query, { limit: 3, afterPosition: 499997 })
      assert.equal(chars, 100)
      reads++
      return { nextPosition: 500000, items: [490000, 499998, 499999, 500000].map(position => ({
        type: position === 499999 ? 'secret_request' : 'command_execution', position, title: null, text: 'x'.repeat(500),
      })) }
    },
    assess: async (data: { type: string; text: string }[]) => {
      assert.equal(data.length, 2)
      assert.ok(data.every(item => item.type === 'command_execution' && item.text.length <= 100))
      return 'shell_poll_loop' as const
    },
  }
  const first = await inspectProgress(input)
  assert.deepEqual(first, { afterPosition: 500000, concern: 'shell_poll_loop' })
  const second = await inspectProgress({ ...input, afterPosition: first.afterPosition })
  assert.equal(second.concern, 'stall')
  await assert.rejects(inspectProgress({ ...input, monitor: { ...monitor, tailMessages: 6 } }))
  assert.equal(reads, 1)
})
