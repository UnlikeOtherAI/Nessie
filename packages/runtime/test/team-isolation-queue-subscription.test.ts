import assert from 'node:assert/strict'
import test from 'node:test'

import { createQueueSubscription } from '../src/queue-subscription.js'
import { DRAIN_STARTED_REASON } from '../src/queue-contract.js'

const gate = () => {
  let release!: () => void
  const promise = new Promise<void>((resolve) => { release = resolve })
  return { promise, release }
}

test('drain immediately informs the handler and successful completion settles the original receipt once', async () => {
  const started = gate()
  const finished = gate()
  const item = Object.freeze({ receipt: 'original' })
  const settles: string[] = []
  let signal!: AbortSignal
  const subscription = createQueueSubscription({ ttlSeconds: 3, pollIntervalMs: 10,
    claim: async () => item, renew: async () => true,
    run: async (claimed, active) => {
      assert.equal(claimed, item); signal = active; started.release(); await finished.promise
    },
    settle: async (claimed, outcome) => { assert.equal(claimed, item); settles.push(outcome); return true },
  })
  await started.promise
  subscription.stop()
  assert.equal(signal.aborted, true)
  assert.equal(signal.reason.message, DRAIN_STARTED_REASON)
  finished.release()
  await subscription.done
  assert.deepEqual(settles, ['done'])
})

test('drain deadline retires the receipt and discards a later handler completion', async () => {
  const started = gate()
  const finished = gate()
  const settles: string[] = []
  const subscription = createQueueSubscription({ ttlSeconds: 3, pollIntervalMs: 10,
    claim: async () => ({ receipt: 'original' }), renew: async () => true,
    run: async () => { started.release(); await finished.promise },
    settle: async (_item, outcome) => { settles.push(outcome); return true },
  })
  await started.promise
  await subscription.abandon('deadline')
  finished.release()
  await subscription.done
  assert.deepEqual(settles, ['abandoned'])
})

test('two failed renewals abort an active handler and refuse completion', async () => {
  const started = gate()
  const settles: string[] = []
  const subscription = createQueueSubscription({ ttlSeconds: 3, pollIntervalMs: 10,
    claim: async () => ({ receipt: 'original' }), renew: async () => false,
    run: async (_item, signal) => {
      started.release()
      await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))
      subscription.stop()
    },
    settle: async (_item, outcome) => { settles.push(outcome); return true },
  })
  await started.promise
  await subscription.done
  assert.deepEqual(settles, ['authority_revoked'])
})
