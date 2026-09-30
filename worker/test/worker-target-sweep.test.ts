import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { currentAdmittedTeamScope, withoutAdmittedTeamScope } from '@nessie/db'
import { startClaimedControlSweeps, startClaimedTeamSweeps, type WorkerDispatchRuntime } from '../src/sweeps/runtime.js'

test('timer discovery has no Team ALS and handles only the broker-selected target', async (t) => {
  let tick: (() => void) | undefined
  let calls = 0
  t.mock.method(globalThis, 'setInterval', (body: () => void) => {
    tick = body
    return { unref: () => undefined }
  })
  t.mock.method(globalThis, 'clearInterval', () => undefined)
  const target = { id: randomUUID(), organizationId: randomUUID(), teamId: randomUUID(),
    receiptId: randomUUID(), revision: '9', sourceVariant: 'primary' }
  const runtime = {
    runTeamSweep: async (kind, handler) => {
      assert.equal(kind, 'document_session_reap')
      assert.equal(currentAdmittedTeamScope(), undefined)
      await handler(target, { runWithFreshClaimAuthority: (body) => body() })
    },
  } as WorkerDispatchRuntime
  const stop = startClaimedTeamSweeps(runtime, [{ kind: 'document_session_reap', intervalMs: 60_000,
    continueTarget: async (received) => { assert.equal(received, target); calls += 1 } }], new AbortController().signal)
  withoutAdmittedTeamScope(() => tick!())
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(calls, 1)
  stop()
})

test('control timers do not install a worker or product scope', async (t) => {
  let tick: (() => void) | undefined
  let calls = 0
  t.mock.method(globalThis, 'setInterval', (body: () => void) => {
    tick = body
    return { unref: () => undefined }
  })
  t.mock.method(globalThis, 'clearInterval', () => undefined)
  const runtime = { runControlTick: async (kind, handler) => {
    assert.equal(kind, 'runner_registration')
    assert.equal(currentAdmittedTeamScope(), undefined)
    await handler()
  } } as WorkerDispatchRuntime
  const stop = startClaimedControlSweeps(runtime, [{ kind: 'runner_registration', intervalMs: 30_000,
    run: async () => { assert.equal(currentAdmittedTeamScope(), undefined); calls += 1 } }], new AbortController().signal)
  tick!()
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(calls, 1)
  stop()
})
