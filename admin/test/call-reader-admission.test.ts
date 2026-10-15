import assert from 'node:assert/strict'
import test from 'node:test'
import type { ApiClient } from '@nessie/client-core'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import type { CallRecord } from '../src/lib/api-client'
import {
  asIncomingCall, incomingCallScope, initialScopedIncomingCalls, isCurrentCallVerification, mayPresentCall,
  readIncomingCall, reduceScopedIncomingCalls,
} from '../src/facades/calls/incoming-call-admission'
import { readActiveCall, refreshCallAfterMutation } from '../src/facades/calls/call-query-admission'
import { callKeys } from '../src/facades/calls/keys'

const NOW = Date.parse('2030-01-01T00:00:00Z')
const CALL = '79000000-0000-4000-8000-000000000001'
const CHANNEL = '79000000-0000-4000-8000-000000000002'
const VIEWER = '79000000-0000-4000-8000-000000000003'
const CALLER = '79000000-0000-4000-8000-000000000004'
const scope = incomingCallScope('team-generation-1', VIEWER, 'session-1')
const record = (patch: Partial<CallRecord> = {}): CallRecord => ({
  id: CALL, channelId: CHANNEL, channelName: 'Direct Message', startedById: CALLER,
  startedByDisplayName: null, startedAt: new Date(NOW).toISOString(), endedAt: null,
  invites: [{ userId: VIEWER, displayName: null, state: 'ringing', respondedAt: null }], participants: [],
  meetingUri: 'https://meeting.example/session', provider: 'jitsi', roomId: null, status: 'ringing', revision: 1,
  ringExpiresAt: new Date(NOW + 60_000).toISOString(), ...patch,
})
const raw = () => ({ ...asIncomingCall(record())!, channelName: 'Copied DM name',
  caller: { ...asIncomingCall(record())!.caller, displayName: 'Copied caller', avatarUrl: 'https://stale.test/photo' } })
const api = (reply: () => Promise<unknown>) => ({ get: reply }) as unknown as Pick<ApiClient, 'get'>
const deferred = <T>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}
const receive = (state = initialScopedIncomingCalls(scope), eventId = '1', revision = 1) =>
  reduceScopedIncomingCalls(state, { type: 'event', scope, value: { currentUserId: VIEWER, eventId, now: NOW,
    event: { event: 'call.incoming', data: { ...raw(), revision } } } })

test('admitted names/null and current channel/URI replace copied incoming presentation without another SSE advance', async () => {
  for (const name of ['Žofie Černá 🍵', '李明', null]) {
    const state = receive()
    assert.equal(state.events.admittedCalls.size, 0)
    const result = await readIncomingCall(api(async () => record({ startedByDisplayName: name, revision: 8 })),
      raw(), VIEWER, () => NOW)
    assert.ok(result)
    const admitted = reduceScopedIncomingCalls(state, { type: 'admitted', scope, call: result,
      expectedRevision: 1, expectedEventId: '1', expectedAttempt: 0, now: NOW })
    assert.equal(admitted.events.admittedCalls.get(CALL)?.caller.displayName, name)
    assert.equal(result.caller.avatarUrl, null)
    assert.equal(result.channelName, 'Direct Message')
    assert.equal(result.meetingUri, record().meetingUri)
    assert.equal(admitted.events.lastEventId, 1n)
    assert.equal(admitted.events.calls.get(CALL)?.revision, 1, 'An unrelated call fact does not replace event ordering')
  }
})

test('403/404/503, null and structurally mismatched/expired/nonrecipient reads never admit copied people', async () => {
  for (const status of [403, 404, 503]) {
    assert.equal(await readIncomingCall(api(async () => { throw Object.assign(new Error('Denied'), { status }) }),
      raw(), VIEWER, () => NOW), null)
  }
  for (const value of [null, record({ id: CHANNEL }), record({ channelId: CALL }), record({ revision: 0 }),
    record({ status: 'ended' }), record({ invites: [] }), record({ ringExpiresAt: new Date(NOW).toISOString() })]) {
    assert.equal(await readIncomingCall(api(async () => value), raw(), VIEWER, () => NOW), null)
  }
})

test('a terminal frame synchronously fences an in-flight read and URL intent', async () => {
  let state = receive()
  const response = deferred<CallRecord>()
  const read = readIncomingCall(api(() => response.promise), raw(), VIEWER, () => NOW)
  state = reduceScopedIncomingCalls(state, { type: 'event', scope, value: {
    currentUserId: VIEWER, eventId: '2', now: NOW,
    event: { event: 'call.updated', data: { callId: CALL, channelId: raw().channelId,
      status: 'ended', meetingUri: null, revision: 2 } },
  } })
  response.resolve(record({ revision: 9 }))
  const result = (await read)!
  state = reduceScopedIncomingCalls(state, { type: 'admitted', scope, call: result,
    expectedRevision: 1, expectedEventId: '1', expectedAttempt: 0, now: NOW })
  assert.equal(state.events.calls.size, 0)
  assert.equal(state.events.admittedCalls.size, 0)
  assert.equal(state.events.lastEventId, 2n)
  assert.equal(mayPresentCall(state, scope, result, 0), false)
})

test('new incoming request generation fences older reads even when the revision is equal', async () => {
  let state = receive()
  const response = deferred<CallRecord>()
  const read = readIncomingCall(api(() => response.promise), raw(), VIEWER, () => NOW)
  state = receive(state, '2', 1)
  response.resolve(record({ revision: 9 }))
  state = reduceScopedIncomingCalls(state, { type: 'admitted', scope, call: (await read)!,
    expectedRevision: 1, expectedEventId: '1', expectedAttempt: 0, now: NOW })
  assert.equal(state.events.admittedCalls.size, 0)
  state = reduceScopedIncomingCalls(state, { type: 'admitted', scope, call: asIncomingCall(record())!,
    expectedRevision: 1, expectedEventId: '2', expectedAttempt: 0, now: NOW })
  assert.equal(state.events.admittedCalls.size, 1)
  state = reduceScopedIncomingCalls(state, { type: 'verify', scope, callId: CALL, eventId: '2' })
  assert.equal(state.events.admittedCalls.size, 0, 'Replay verification retires an earlier admitted presentation')
  assert.equal(state.events.lastEventId, 2n)
})

test('account, team-generation and session switches reject old deferred admission before presentation', async () => {
  for (const nextScope of [incomingCallScope('team-generation-1', CALLER, 'session-1'),
    incomingCallScope('team-generation-2', VIEWER, 'session-1'), incomingCallScope('team-generation-1', VIEWER, 'session-2')]) {
    const response = deferred<CallRecord>()
    const read = readIncomingCall(api(() => response.promise), raw(), VIEWER, () => NOW)
    let state = reduceScopedIncomingCalls(receive(), { type: 'reset', scope: nextScope })
    response.resolve(record())
    state = reduceScopedIncomingCalls(state, { type: 'admitted', scope, call: (await read)!,
      expectedRevision: 1, expectedEventId: '1', expectedAttempt: 0, now: NOW })
    assert.equal(state.scope, nextScope)
    assert.equal(state.events.admittedCalls.size, 0)
    assert.equal(mayPresentCall(state, scope, raw(), 0), false)
  }
})

test('same-event replay refusal fences an older successful verification attempt without advancing SSE', async () => {
  for (const status of [null, 403, 503]) {
    let state = reduceScopedIncomingCalls(receive(), { type: 'verify', scope, callId: CALL, eventId: '1' })
    const first = deferred<CallRecord>(), second = deferred<CallRecord | null>()
    const oldRead = readIncomingCall(api(() => first.promise), raw(), VIEWER, () => NOW)
    state = receive(state, '1') // The existing reducer rejects the repeated SSE ID.
    state = reduceScopedIncomingCalls(state, { type: 'verify', scope, callId: CALL, eventId: '1' })
    const newRead = readIncomingCall(api(async () => {
      const value = await second.promise
      if (status) throw Object.assign(new Error('Refused'), { status })
      return value
    }), raw(), VIEWER, () => NOW)
    second.resolve(null)
    assert.equal(await newRead, null)
    first.resolve(record({ startedByDisplayName: 'Older successful reader', revision: 9 }))
    state = reduceScopedIncomingCalls(state, { type: 'admitted', scope, call: (await oldRead)!,
      expectedRevision: 1, expectedEventId: '1', expectedAttempt: 1, now: NOW })
    assert.equal(state.events.admittedCalls.size, 0)
    assert.equal(state.verificationAttempts.get(CALL), 2)
    assert.equal(state.events.lastEventId, 1n)
    // The current attempt still accepts a valid newer record without changing stream order.
    state = reduceScopedIncomingCalls(state, { type: 'admitted', scope,
      call: asIncomingCall(record({ startedByDisplayName: 'Current reader', revision: 8 }))!,
      expectedRevision: 1, expectedEventId: '1', expectedAttempt: 2, now: NOW })
    assert.equal(state.events.admittedCalls.get(CALL)?.caller.displayName, 'Current reader')
    assert.equal(state.events.lastEventId, 1n)
  }
})

test('URL reads share verification attempts with same-ID replay before presentation or accept eligibility', async () => {
  for (const status of [null, 403, 503]) {
    let state = reduceScopedIncomingCalls(receive(), { type: 'verify', scope, callId: CALL, eventId: '1' })
    state = reduceScopedIncomingCalls(state, { type: 'verify-intent', scope, callId: CALL })
    const urlAttempt = state.verificationAttempts.get(CALL)!
    assert.equal(urlAttempt, 2)
    const olderUrl = deferred<CallRecord>(), newerReplay = deferred<CallRecord | null>()
    const urlRead = olderUrl.promise
    state = receive(state, '1')
    state = reduceScopedIncomingCalls(state, { type: 'verify', scope, callId: CALL, eventId: '1' })
    const replayRead = readIncomingCall(api(async () => {
      const value = await newerReplay.promise
      if (status) throw Object.assign(new Error('Refused'), { status })
      return value
    }), raw(), VIEWER, () => NOW)
    newerReplay.resolve(null)
    assert.equal(await replayRead, null)
    olderUrl.resolve(record({ revision: 9 }))
    const incoming = asIncomingCall(await urlRead)!
    assert.equal(mayPresentCall(state, scope, incoming, urlAttempt), false)
    assert.equal(isCurrentCallVerification(state, scope, CALL, urlAttempt), false)
    assert.equal(state.events.lastEventId, 1n)
    assert.equal(state.events.incomingEventIds.get(CALL), '1')
    assert.equal(mayPresentCall(state, scope, incoming, 3), true)
    // A newer URL lookup also fences an earlier SSE read, without needing a frame.
    state = reduceScopedIncomingCalls(state, { type: 'verify-intent', scope, callId: CALL })
    state = reduceScopedIncomingCalls(state, { type: 'admitted', scope, call: incoming,
      expectedRevision: 1, expectedEventId: '1', expectedAttempt: 3, now: NOW })
    assert.equal(state.events.admittedCalls.size, 0)
    assert.equal(state.events.lastEventId, 1n)
  }
})

test('bound mutation ACK never overwrites canonical cache; refused/null refresh clears rather than reopens it', async () => {
  for (const status of [null, 403, 404, 503]) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
    const canonical = record({ startedByDisplayName: 'Canonical caller' })
    const ack = record({ startedByDisplayName: 'Copied ACK person', channelName: 'Copied ACK DM' })
    client.setQueryData(callKeys.forChannel(CHANNEL), canonical)
    const response = deferred<CallRecord | null>()
    const observer = new QueryObserver(client, { queryKey: callKeys.forChannel(CHANNEL), staleTime: Infinity,
      queryFn: () => readActiveCall(api(async () => {
        const value = await response.promise
        if (status) throw Object.assign(new Error('Refused'), { status })
        return value
      }), CHANNEL) })
    const unsubscribe = observer.subscribe(() => undefined)
    const refresh = refreshCallAfterMutation(client, CHANNEL, ack, true)
    assert.equal(client.getQueryData(callKeys.forChannel(CHANNEL)), canonical)
    response.resolve(null)
    await refresh
    assert.equal(client.getQueryData(callKeys.forChannel(CHANNEL)), null)
    unsubscribe(); client.clear()
  }
})

test('local mutation ACK behavior keeps the exact locally authoritative name and action IDs', () => {
  const client = new QueryClient()
  const local = record({ startedByDisplayName: 'Local person' })
  refreshCallAfterMutation(client, CHANNEL, local, false)
  assert.equal(client.getQueryData(callKeys.forChannel(CHANNEL)), local)
  client.clear()
})
