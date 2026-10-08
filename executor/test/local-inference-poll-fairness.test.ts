import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { LocalInferenceCoordinator } from '../src/local-inference-coordinator.js'
import { LocalInferenceHostLoop } from '../src/local-inference-host.js'
import { apiFor, machineKeys, receiptJournal, RESOURCE_ID, ORG_ID } from './fixtures/local-inference-host.js'
import { nativeInferenceSecurityHelper, verifyInferenceTestState } from './fixtures/local-inference-security.js'

const gate = () => {
  let release!: () => void
  const promise = new Promise<void>((resolve) => { release = resolve })
  return { promise, release }
}

const fixture = async (t: test.TestContext) => {
  const directory = await mkdtemp(join(tmpdir(), 'nessie-poll-fairness-'))
  t.after(async () => { await rm(directory, { recursive: true, force: true }) })
  const security = { platform: 'win32' as const, helper: verifyInferenceTestState }
  const first = await LocalInferenceCoordinator.open({ directory, security })
  const second = await LocalInferenceCoordinator.open({ directory, security })
  await first.syncControl({ resourceId: RESOURCE_ID, capacity: 1, controlRevision: 1, paused: false, healthReason: null })
  t.diagnostic(nativeInferenceSecurityHelper ? 'Real Windows native security helper.' : 'Portable Windows wire verdict.')
  return { first, second }
}

const host = (coordinator: LocalInferenceCoordinator) => {
  const { api } = apiFor(null)
  const identity = machineKeys()
  let polls = 0
  let boundary: (() => Promise<void>) | undefined
  api.poll = async () => {
    polls += 1
    await boundary?.()
    return { attempt: null, dispatchFence: null, admission: null }
  }
  const loop = new LocalInferenceHostLoop({
    api, coordinator, journal: receiptJournal().journal, isPaused: () => false,
    origin: 'http://127.0.0.1:11434',
    identity: { machinePrivateKey: identity.privateKey, hostId: randomUUID(), organizationId: ORG_ID, connectionEpoch: '1' },
  })
  return { loop, polls: () => polls, boundary: (next?: () => Promise<void>) => { boundary = next } }
}

test('an idle host cannot repeatedly retake capacity ahead of another host waiting to poll', async (t) => {
  const { first, second } = await fixture(t)
  const idle = host(first)
  const waiting = host(second)
  const reached = gate()
  const release = gate()
  idle.boundary(async () => { reached.release(); await release.promise })
  const idlePoll = idle.loop.pollOnce()
  await reached.promise
  try {
    assert.deepEqual(await waiting.loop.pollOnce(), { kind: 'idle' })
    assert.equal(waiting.polls(), 0, 'The two calls overlap while the idle host holds the real slot.')
  } finally { release.release(); await idlePoll }
  idle.boundary()
  await idle.loop.pollOnce()
  assert.equal(idle.polls(), 1, 'An idle host must yield its next turn to the host that already waited.')
  await waiting.loop.pollOnce()
  assert.equal(waiting.polls(), 1, 'The waiting team reaches the server without changing physical capacity.')
  await idle.loop.pollOnce()
  assert.equal(idle.polls(), 2, 'Both hosts continue after the waiter has taken its turn.')
})
