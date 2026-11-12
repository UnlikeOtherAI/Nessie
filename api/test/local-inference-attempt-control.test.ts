import assert from 'node:assert/strict'
import test from 'node:test'

import { controlLocalInferenceAttempt } from '../src/services/local-inference-attempt-control.js'

const now = new Date('2026-09-20T12:00:00.000Z')

test('revoked daemon authorization fences control before reading an attempt', async () => {
  let read = false
  const state = await controlLocalInferenceAttempt({
    attemptId: 'attempt', dispatchFence: 1, hostId: 'host', hostEpoch: 1, now,
    stillAuthorized: async () => false,
    tx: { localInferenceAttempt: { findFirst: async () => { read = true } } } as never,
  })
  assert.equal(state, 'fenced')
  assert.equal(read, false)
})

test('control accepts and renews a leased attempt', async () => {
  let update: unknown
  const state = await controlLocalInferenceAttempt({
    attemptId: 'attempt', dispatchFence: 3, hostId: 'host', hostEpoch: 1, now,
    stillAuthorized: async () => true,
    tx: {
      $queryRaw: async () => [],
      run: { findUnique: async () => ({ status: 'running', cancelRequestedAt: null }) },
      localInferenceAttempt: {
        findFirst: async () => ({ id: 'attempt', runId: 'run', hostEpoch: 1, leaseExpiresAt: new Date('2026-09-20T12:01:00.000Z'),
          deadlineAt: new Date('2026-09-20T12:01:00.000Z'), dispatchFence: 3, state: 'leased' }),
        updateMany: async (input: unknown) => { update = input; return { count: 1 } },
      },
    } as never,
  })
  assert.equal(state, 'active')
  assert.deepEqual(update, {
    where: { id: 'attempt', dispatchFence: 3, state: { in: ['leased', 'accepted'] } },
    data: { acceptedAt: now, leaseExpiresAt: new Date('2026-09-20T12:01:00.000Z'), state: 'accepted' },
  })
})

test('a terminal transition winning the renew CAS never reports active', async () => {
  const state = await controlLocalInferenceAttempt({
    attemptId: 'attempt', dispatchFence: 3, hostId: 'host', hostEpoch: 1, now,
    stillAuthorized: async () => true,
    tx: {
      $queryRaw: async () => [],
      run: { findUnique: async () => ({ status: 'running', cancelRequestedAt: null }) },
      localInferenceAttempt: {
        findFirst: async () => ({ id: 'attempt', runId: 'run', hostEpoch: 1, leaseExpiresAt: new Date('2026-09-20T12:01:00.000Z'),
          deadlineAt: new Date('2026-09-20T12:01:00.000Z'), dispatchFence: 3, state: 'leased' }),
        updateMany: async () => ({ count: 0 }),
      },
    } as never,
  })
  assert.equal(state, 'fenced')
})
