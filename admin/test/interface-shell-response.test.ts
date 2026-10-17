import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { duringShellResponse } from '../e2e/interface-performance/scenarios/perf-02/shell-response.mjs'
import { measureScenario } from '../e2e/interface-performance/harness/browser-measurement.mjs'

test('recipient events have one global shell owner even when the desktop bell is absent', () => {
  const shell = readFileSync(new URL('../src/layouts/admin-shell/useAdminShell.ts', import.meta.url), 'utf8')
  const bell = readFileSync(new URL('../src/layouts/admin-shell/AlertsBell.tsx', import.meta.url), 'utf8')
  assert.equal(shell.match(/useAlertEvents\(\)/g)?.length, 1)
  assert.doesNotMatch(bell, /useAlertEvents/)
})

const response = (method = 'GET', finished = async (): Promise<Error | null> => null) => ({
  url: () => 'http://fixture/api/alerts', request: () => ({ method: () => method }), finished,
})

test('shell interaction waits for its exact method and completed response and releases both listeners', async () => {
  const page = new EventEmitter()
  const expected = response()
  const result = await duringShellResponse(page, '/api/alerts', async () => {
    page.emit('response', response('POST'))
    page.emit('response', expected)
  })
  assert.equal(result, expected)
  assert.equal(page.listenerCount('response'), 0)
  assert.equal(page.listenerCount('close'), 0)
})

test('an absent owning control fails without leaving a rejecting response waiter', async () => {
  const page = new EventEmitter()
  const failure = new Error('The phone has no desktop dropdown')
  await assert.rejects(duringShellResponse(page, '/api/alerts', async () => { throw failure }),
    (error) => error === failure)
  assert.equal(page.listenerCount('response'), 0)
  assert.equal(page.listenerCount('close'), 0)
})

test('a response timeout is handled before a held control finishes; its late rejection remains handled', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const page = new EventEmitter()
  let rejectAction!: (error: Error) => void
  const action = new Promise<never>((_resolve, reject) => { rejectAction = reject })
  const rejected = assert.rejects(duringShellResponse(page, '/api/alerts', () => action, { timeoutMs: 25 }),
    /No GET \/api\/alerts response in 25ms/)
  t.mock.timers.tick(25)
  await rejected
  rejectAction(new Error('The absent control eventually times out'))
  await Promise.resolve()
  assert.equal(page.listenerCount('response'), 0)
  assert.equal(page.listenerCount('close'), 0)
})

test('an action failure retires a held response body and its later failed completion', async () => {
  const page = new EventEmitter()
  let finish!: (error: Error) => void
  const body = new Promise<Error>((resolve) => { finish = resolve })
  await assert.rejects(duringShellResponse(page, '/api/alerts', async () => {
    page.emit('response', response('GET', () => body))
    throw new Error('Action failed after headers')
  }), /Action failed after headers/)
  finish(new Error('Response subsequently aborted'))
  await Promise.resolve()
  assert.equal(page.listenerCount('response'), 0)
  assert.equal(page.listenerCount('close'), 0)
})

test('page closure releases the pending shell response', async () => {
  const page = new EventEmitter()
  await assert.rejects(duringShellResponse(page, '/api/alerts', async () => { page.emit('close') }),
    /Page closed before GET \/api\/alerts/)
  assert.equal(page.listenerCount('response'), 0)
})

test('a shell action error reaches the common measurement failure with its request receipt', async () => {
  const page = Object.assign(new EventEmitter(), {
    evaluate: async (_callback: unknown, boundary?: unknown) => boundary ? [] : { timeOrigin: 0, now: 0 },
  })
  const context = { newCDPSession: async () => Object.assign(new EventEmitter(), {
    send: async () => ({ metrics: [{ name: 'TaskDuration', value: 0 }, { name: 'ScriptDuration', value: 0 }] }),
    detach: async () => {},
  }) }
  await assert.rejects(measureScenario({ page, context, fixture: {}, baseURL: 'http://fixture',
    profile: 'standard', viewport: 'phone', scenario: { run: async () =>
      duringShellResponse(page, '/api/alerts', async () => { throw new Error('Missing phone doorway') }) } }),
  (error: unknown) => {
    assert.ok(error instanceof Error)
    assert.equal(error.message, 'Missing phone doorway')
    assert.ok('measurement' in error)
    const measurement = error.measurement
    assert.ok(typeof measurement === 'object' && measurement !== null && 'requests' in measurement)
    const requests = measurement.requests
    assert.ok(typeof requests === 'object' && requests !== null && 'attempted' in requests)
    assert.equal(requests.attempted, 0)
    return true
  })
})
