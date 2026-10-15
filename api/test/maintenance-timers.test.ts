import assert from 'node:assert/strict'
import test from 'node:test'
import { createMaintenanceTimers } from '../src/services/maintenance-timers.js'

test('maintenance shutdown waits for the active body and prevents another tick', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  let release!: () => void
  const barrier = new Promise<void>((resolve) => { release = resolve })
  let calls = 0
  const timers = createMaintenanceTimers()
  timers.every(100, async () => { calls += 1; await barrier })
  t.mock.timers.tick(100)
  await Promise.resolve()
  assert.equal(calls, 1)
  t.mock.timers.tick(100)
  await Promise.resolve()
  assert.equal(calls, 1, 'an in-flight sweep cannot overlap itself')
  let stopped = false
  const stop = timers.stop().then(() => { stopped = true })
  await Promise.resolve()
  assert.equal(stopped, false)
  release()
  await stop
  assert.equal(stopped, true)
  t.mock.timers.tick(1000)
  await Promise.resolve()
  assert.equal(calls, 1)
})

test('an in-flight recovery body cannot stop the independent expiry timer', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  let release!: () => void
  const recovery = new Promise<void>((resolve) => { release = resolve })
  let expired = 0
  const timers = createMaintenanceTimers()
  timers.every(100, async () => { await recovery })
  timers.every(100, async () => { expired += 1 })
  t.mock.timers.tick(100)
  await new Promise<void>((resolve) => { setImmediate(resolve) })
  assert.equal(expired, 1)
  t.mock.timers.tick(100)
  await new Promise<void>((resolve) => { setImmediate(resolve) })
  assert.equal(expired, 2)
  const stop = timers.stop()
  release()
  await stop
})
