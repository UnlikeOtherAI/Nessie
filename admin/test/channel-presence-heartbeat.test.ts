import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  createPresenceHeartbeatController,
  HEARTBEAT_MS,
  HEARTBEAT_TIMEOUT_MS,
} from '../src/providers/PresenceProvider.js'

const source = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

type Deferred = {
  promise: Promise<void>
  reject: (reason?: unknown) => void
  resolve: () => void
}

const deferred = (): Deferred => {
  let resolve!: () => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, reject, resolve }
}

test('heartbeat timeout stays strictly shorter than the interval period', () => {
  assert.ok(HEARTBEAT_TIMEOUT_MS > 0 && HEARTBEAT_TIMEOUT_MS < HEARTBEAT_MS)
})

test('overlapping interval ticks do not stack concurrent heartbeat requests', async () => {
  const pending: { active: boolean; defer: Deferred; signal: AbortSignal }[] = []
  const controller = createPresenceHeartbeatController((body, { signal }) => {
    const defer = deferred()
    pending.push({ active: body.active, defer, signal })
    return defer.promise
  }, 5_000)

  try {
    assert.equal(controller.send(true, 'interval'), true)
    assert.equal(controller.isInFlight(), true)
    assert.equal(pending.length, 1)

    // Subsequent interval ticks while the first request is still in flight are skipped.
    assert.equal(controller.send(true, 'interval'), false)
    assert.equal(controller.send(true, 'interval'), false)
    assert.equal(pending.length, 1)
    assert.equal(pending[0]?.signal.aborted, false)

    // Completing the request releases the single-flight guard for the next tick.
    pending[0]!.defer.resolve()
    await pending[0]!.defer.promise
    await new Promise((resolve) => setTimeout(resolve, 0))

    assert.equal(controller.isInFlight(), false)
    assert.equal(controller.send(true, 'interval'), true)
    assert.equal(pending.length, 2)
  } finally {
    controller.cancel()
  }
})

test('a hung heartbeat times out, aborts its signal, and allows later ticks to recover', async () => {
  const calls: { active: boolean; signal: AbortSignal }[] = []
  const controller = createPresenceHeartbeatController((body, { signal }) => {
    calls.push({ active: body.active, signal })
    // Simulate a stalled network request that never resolves on its own.
    return new Promise(() => undefined)
  }, 25)

  try {
    assert.equal(controller.send(true, 'interval'), true)
    assert.equal(calls.length, 1)
    assert.equal(calls[0]?.signal.aborted, false)

    // While still within the timeout window, another interval tick is skipped.
    assert.equal(controller.send(true, 'interval'), false)
    assert.equal(calls.length, 1)

    // Once the timeout elapses, the hung request is aborted and the guard clears.
    await new Promise((resolve) => setTimeout(resolve, 45))
    assert.equal(calls[0]?.signal.aborted, true)
    assert.equal(controller.isInFlight(), false)

    assert.equal(controller.send(true, 'interval'), true)
    assert.equal(calls.length, 2)
    assert.equal(calls[1]?.signal.aborted, false)
  } finally {
    controller.cancel()
  }
})

test('a state-transition heartbeat aborts a stale in-flight request and sends the fresh state', async () => {
  const calls: { active: boolean; defer: Deferred; signal: AbortSignal }[] = []
  const controller = createPresenceHeartbeatController((body, { signal }) => {
    const defer = deferred()
    calls.push({ active: body.active, defer, signal })
    return defer.promise
  }, 5_000)

  try {
    assert.equal(controller.send(true, 'interval'), true)
    assert.equal(calls.length, 1)

    // Local state transitions to away: abort the stale request and send immediately.
    assert.equal(controller.send(false, 'transition'), true)
    assert.equal(calls.length, 2)
    assert.equal(calls[0]?.signal.aborted, true)
    assert.equal(calls[1]?.active, false)
    assert.equal(calls[1]?.signal.aborted, false)
    assert.equal(controller.isInFlight(), true)

    // Rejecting the aborted first request must not clear the newer in-flight guard.
    calls[0]!.defer.reject(new DOMException('Aborted', 'AbortError'))
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(controller.isInFlight(), true)
    assert.equal(controller.send(false, 'interval'), false)
    assert.equal(calls.length, 2)

    controller.cancel()
    assert.equal(calls[1]?.signal.aborted, true)
    assert.equal(controller.isInFlight(), false)
  } finally {
    controller.cancel()
  }
})

test('PresenceProvider forwards the AbortSignal and cancels in-flight heartbeats on cleanup', () => {
  const provider = source('../src/providers/PresenceProvider.tsx')
  assert.match(provider,
    /apiClient\.post\('\/api\/v1\/identity\/presence\/heartbeat', body, undefined, undefined, options\)/)
  assert.match(provider, /controller\.send\(localStateRef\.current === 'online', 'interval'\)/)
  assert.match(provider, /heartbeatRef\.current\?\.send\(localState === 'online', 'transition'\)/)
  assert.match(provider, /controller\.cancel\(\)/)
})
