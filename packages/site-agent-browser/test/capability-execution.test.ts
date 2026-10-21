import assert from 'node:assert/strict'
import { test } from 'node:test'
import { executeSiteAgentCallback } from '../src/capability-execution.js'

test('aborting an uncooperative owner releases its caller and lets subsequent work complete', async () => {
  const controller = new AbortController()
  let started = false
  const pending = executeSiteAgentCallback(controller.signal, () => {
    started = true
    return new Promise<never>(() => undefined)
  })
  await Promise.resolve()
  assert.equal(started, true)
  controller.abort()
  await assert.rejects(pending, /execution_aborted/)
  assert.equal(await executeSiteAgentCallback(new AbortController().signal, () => 'next operation'), 'next operation')
})

test('a cancelled request never enters a callback even when its cancellation precedes the microtask', async () => {
  const controller = new AbortController()
  controller.abort()
  let calls = 0
  await assert.rejects(executeSiteAgentCallback(controller.signal, () => { calls++; return true }), /execution_aborted/)
  assert.equal(calls, 0)
})

test('ordinary synchronous and asynchronous callback completions preserve their actual result', async () => {
  const signal = new AbortController().signal
  const value = { status: 'refused', reason: 'current_owner_refused' }
  assert.equal(await executeSiteAgentCallback(signal, () => value), value)
  assert.equal(await executeSiteAgentCallback(signal, async () => value), value)
})
