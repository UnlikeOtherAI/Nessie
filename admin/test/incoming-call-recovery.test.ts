import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientError } from '@nessie/client-core'
import { parseChannelId, parseUserId, type CallIncomingEvent } from '@nessie/schemas'
import { createIncomingCallRecovery } from '../src/facades/calls/incoming-call-recovery.js'
import type { IncomingCallRead } from '../src/facades/calls/incoming-call-reader.js'
import { initialIncomingCallState, reconcileIncomingCallSnapshot,
  reduceIncomingCallEvent } from '../src/facades/calls/incoming-call-reducer.js'
import type { EventStreamConnection } from '../src/facades/realtime/event-stream-fanout.js'

const now = Date.parse('2026-10-16T12:00:00Z')
const user = parseUserId('70000000-0000-4000-8000-000000000011')
const ring = (revision = 1, id = '70000000-0000-4000-8000-000000000012'): CallIncomingEvent => ({
  callId: id, channelId: parseChannelId('70000000-0000-4000-8000-000000000013'), channelName: 'current',
  caller: { id: user, displayName: 'local caller', avatarUrl: null },
  expiresAt: new Date(now + 30_000).toISOString(), meetingUri: 'https://meet.example.test/current', revision,
})
const deferred = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
const attempt = (controller = new AbortController()): EventStreamConnection => ({
  openedAt: now, resumed: false, signal: controller.signal,
})

test('snapshot absence and older values cannot erase calls touched after request start or revive a tombstone', () => {
  let state = initialIncomingCallState()
  state = reduceIncomingCallEvent(state, { currentUserId: user, now, eventId: '1',
    event: { event: 'call.incoming', data: ring(1) } })
  const startedVersion = state.version
  state = reduceIncomingCallEvent(state, { currentUserId: user, now,
    event: { event: 'call.incoming', data: ring(2) } })
  assert.equal(state.lastEventId, 1n, 'idless live frames must never invent replay ids')
  state = reconcileIncomingCallSnapshot(state, { calls: [], startedVersion, currentUserId: user, now })
  assert.equal(state.calls.get(ring().callId)?.revision, 2)
  state = reduceIncomingCallEvent(state, { currentUserId: user, now, eventId: '2',
    event: { event: 'call.invite.updated', data: { callId: ring().callId, userId: user, state: 'accepted', revision: 3 } } })
  state = reconcileIncomingCallSnapshot(state, { calls: [ring(2)], startedVersion, currentUserId: user, now })
  assert.equal(state.calls.size, 0)
  state = reduceIncomingCallEvent(state, { currentUserId: user, now,
    event: { event: 'call.incoming', data: ring(2) } })
  assert.equal(state.calls.size, 0, 'old publisher replay cannot resurrect a terminal revision')
  assert.equal(state.lastEventId, 2n)
})

test('only a complete successful current snapshot removes an untouched invitation', () => {
  let state = reduceIncomingCallEvent(initialIncomingCallState(), { currentUserId: user, now,
    event: { event: 'call.incoming', data: ring() } })
  state = reconcileIncomingCallSnapshot(state, { calls: [], startedVersion: state.version, currentUserId: user, now })
  assert.equal(state.calls.size, 0)
  state = reduceIncomingCallEvent(state, { currentUserId: user, now,
    event: { event: 'call.incoming', data: ring() } })
  assert.equal(state.calls.size, 0, 'absence tombstones a stale retained announcement')
})

test('an old API partial announcement read removes only checked calls and never newer live updates', () => {
  let state = initialIncomingCallState()
  const first = ring()
  const second = ring(1, '70000000-0000-4000-8000-000000000021')
  for (const call of [first, second]) state = reduceIncomingCallEvent(state, {
    currentUserId: user, now, event: { event: 'call.incoming', data: call } })
  const startedVersion = state.version
  state = reduceIncomingCallEvent(state, { currentUserId: user, now,
    event: { event: 'call.incoming', data: { ...second, revision: 2 } } })
  state = reconcileIncomingCallSnapshot(state, { calls: [], startedVersion, currentUserId: user, now,
    checkedCallIds: new Set([first.callId]) })
  assert.deepEqual([...state.calls.keys()], [second.callId])
  assert.equal(state.calls.get(second.callId)?.revision, 2)
})

test('attach and a burst of >5000 recovery notifications coalesce and keep newer live state during the snapshot', async () => {
  let state = initialIncomingCallState()
  const first = deferred<IncomingCallRead>()
  const second = deferred<IncomingCallRead>()
  let reads = 0
  const recovery = createIncomingCallRecovery({ isCurrent: () => true, version: () => state.version,
    load: () => ++reads === 1 ? first.promise : second.promise,
    apply: ({ calls }, startedVersion) => {
      state = reconcileIncomingCallSnapshot(state, { calls, startedVersion, currentUserId: user, now })
    }, retire: () => { state = initialIncomingCallState() } })
  const connection = attempt()
  recovery.connected(connection)
  state = reduceIncomingCallEvent(state, { currentUserId: user, now, eventId: '5001',
    event: { event: 'call.incoming', data: ring() } })
  for (let index = 0; index < 5_001; index += 1) recovery.recover(connection)
  assert.equal(reads, 1)
  first.resolve({ calls: [] })
  await flush()
  assert.equal(state.calls.size, 1, 'an in-flight empty snapshot must preserve the call received after it started')
  assert.equal(reads, 2, 'one catch-up covers the coalesced gap, independent of history count')
  second.resolve({ calls: [ring()] })
  await flush()
  assert.equal(state.calls.size, 1)
  recovery.dispose()
})

test('new connections, team/account retirement and aborts discard delayed snapshots', async () => {
  const old = deferred<IncomingCallRead>()
  const next = deferred<IncomingCallRead>()
  let reads = 0
  let applied = 0
  let current = true
  const signals: AbortSignal[] = []
  const recovery = createIncomingCallRecovery({ isCurrent: () => current, version: () => 0,
    load: (signal) => { signals.push(signal); return ++reads === 1 ? old.promise : next.promise },
    apply: () => { applied += 1 }, retire: () => undefined })
  recovery.connected(attempt())
  const second = attempt()
  recovery.connected(second)
  assert.equal(signals[0]?.aborted, true)
  old.resolve({ calls: [ring()] })
  await flush()
  assert.equal(applied, 0)
  current = false
  recovery.dispose()
  next.resolve({ calls: [ring()] })
  await flush()
  assert.equal(signals[1]?.aborted, true)
  assert.equal(applied, 0)
})

test('transient read failure retains state, while definitive refusals retire the attempt', async () => {
  for (const status of [500, 401, 403, 404]) {
    let retired = 0
    let reads = 0
    const recovery = createIncomingCallRecovery({ isCurrent: () => true, version: () => 0,
      load: async () => { reads += 1; throw new ApiClientError('fixture', undefined, status) },
      apply: () => assert.fail('a failed read cannot provide an authoritative snapshot'),
      retire: () => { retired += 1 } })
    const connection = attempt()
    recovery.connected(connection)
    await flush()
    assert.equal(retired, status === 500 ? 0 : 1)
    recovery.recover(connection)
    await flush()
    assert.equal(reads, status === 500 ? 2 : 1)
    recovery.dispose()
  }
})
