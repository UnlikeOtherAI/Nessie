import assert from 'node:assert/strict'
import test from 'node:test'
import * as Option from 'effect/Option'
import { SourceContracts as C, ThreadState } from '@nessie/t3-session-source/client'
import { activateTeamContent, readTeamContentContext, retireTeamContent } from '../src/lib/team-content-context'
import { assertT3ThreadLifetime, bindT3ThreadPort, hasLiveT3ThreadState, selectT3ThreadRead,
  type T3ThreadBinding, type T3ThreadScope } from '../src/facades/executors/t3-session/thread-port'
import { fullItem, projection } from '../e2e/t3-session-surface/history-data'

const deferred = <T>() => Promise.withResolvers<T>()
const now = Date.parse('2026-11-08T12:00:00Z')

/** Controlled original-codec state and host IO. This fixture grants no access or real host readiness. */
const fixture = () => {
  activateTeamContent({ apiOrigin: 'https://api.example', userId: 'fixture', organizationId: 'org', teamId: 'team' })
  const binding: T3ThreadBinding = { content: readTeamContentContext(), requestKey: 'same-uuid-route' }
  let current: T3ThreadBinding | undefined = binding
  const controller = new AbortController()
  const scope: T3ThreadScope = {
    identity: { source: 't3', executorId: '11111111-1111-4111-8111-111111111111',
      sessionId: '22222222-2222-4222-8222-222222222222', environmentId: C.EnvironmentId.make('environment/一'),
      threadId: projection.thread.id, physicalRootKey: 'root/一', captureGeneration: 'capture/一' },
    routeKey: 'opaque/mount', scopeKey: crypto.randomUUID(), signal: controller.signal,
    credentialScope: { kind: 'thread_read', environmentId: C.EnvironmentId.make('environment/一'),
      threadId: projection.thread.id }, authorizationExpiresAt: new Date(now + 60_000).toISOString(),
  }
  let state: ThreadState.EnvironmentThreadState = {
    ...ThreadState.EMPTY_ENVIRONMENT_THREAD_STATE, data: Option.some(projection), status: 'cached',
  }
  const closed = deferred<void>()
  const item = deferred<{ item: typeof fullItem }>()
  const history = deferred<{ _tag: 'loaded' }>()
  let itemCalls = 0
  let historyCalls = 0
  let historyFailures = 0
  let itemSignal: AbortSignal | undefined
  const port = bindT3ThreadPort(scope, {
    closed: closed.promise,
    dispose: async () => { closed.resolve(); controller.abort() },
    readItem: async (_input, signal) => { itemCalls++; itemSignal = signal; return item.promise },
    loadEarlier: async () => { historyCalls++; return history.promise },
  }, () => {
    assertT3ThreadLifetime(binding, current, scope.signal, scope.authorizationExpiresAt, now)
    return state
  }, () => { historyFailures++ })
  return { binding, scope, port, controller, item, history, closed,
    counts: () => ({ itemCalls, historyCalls, historyFailures }), itemSignal: () => itemSignal,
    replace: () => { current = { ...binding } },
    state: (next: ThreadState.EnvironmentThreadState) => { state = next },
  }
}

test('a new opening with the same route cannot display the prior port before effects reset it', () => {
  const f = fixture()
  const record = { binding: f.binding, port: f.port }
  assert.equal(selectT3ThreadRead(f.binding, record, now)?.port, f.port)
  assert.equal(selectT3ThreadRead({ ...f.binding }, record, now), undefined)
  assert.equal(selectT3ThreadRead(undefined, record, now), undefined)
  assert.equal(selectT3ThreadRead({ ...f.binding, requestKey: 'another-route' }, record, now), undefined)
  assert.equal(selectT3ThreadRead(f.binding, { binding: f.binding }, now)?.port, undefined,
    'connect/bootstrap without original state and handle exposes no port')
  assert.equal(Option.getOrNull(f.port.state.data), projection)
  assert.deepEqual(f.port.identity, f.scope.identity)
  assert.equal(f.port.signal, f.scope.signal)
  assert.equal('connection' in f.port, false)
  assert.equal('credential' in f.port, false)
})

test('the render fence withholds aborted, expired, malformed-deadline and retired-account state', () => {
  for (const expires of [new Date(now).toISOString(), 'invalid']) {
    const f = fixture()
    const port = { ...f.port, authorizationExpiresAt: expires }
    assert.equal(selectT3ThreadRead(f.binding, { binding: f.binding, port }, now), undefined)
    assert.throws(() => assertT3ThreadLifetime(f.binding, f.binding, port.signal, expires, now), /RETIRED/u)
  }
  const f = fixture()
  f.controller.abort()
  assert.equal(selectT3ThreadRead(f.binding, { binding: f.binding, port: f.port }, now), undefined)
  const next = fixture()
  retireTeamContent()
  assert.equal(selectT3ThreadRead(next.binding, { binding: next.binding, port: next.port }, now), undefined)
  assert.throws(next.port.assertCurrent, /RETIRED/u)
})

test('retained callbacks reject a replacement host even when its route and IDs are identical', async () => {
  const f = fixture()
  f.replace()
  await assert.rejects(f.port.loadEarlier(), /RETIRED/u)
  await assert.rejects(f.port.readItem({ threadId: fullItem.threadId, itemId: fullItem.id },
    new AbortController().signal), /RETIRED/u)
  assert.deepEqual(f.counts(), { itemCalls: 0, historyCalls: 0, historyFailures: 0 })
})

test('original history and item results cannot escape a host replaced while reads are pending', async () => {
  for (const outcome of ['success', 'error']) {
    const f = fixture()
    const history = f.port.loadEarlier()
    const item = f.port.readItem({ threadId: fullItem.threadId, itemId: fullItem.id }, new AbortController().signal)
    f.replace()
    if (outcome === 'success') {
      f.history.resolve({ _tag: 'loaded' })
      f.item.resolve({ item: fullItem })
    } else {
      f.history.reject(new Error('obsolete history diagnostic'))
      f.item.reject(new Error('obsolete item diagnostic'))
    }
    await assert.rejects(history, /RETIRED/u)
    await assert.rejects(item, /RETIRED/u)
    assert.equal(f.counts().historyFailures, 0, 'a stale failure must not change the replacement history')
  }
})

test('caller abort and host retirement fence lazy items; inherited thread identity is not widened', async () => {
  const f = fixture()
  const caller = new AbortController()
  await assert.rejects(f.port.readItem({ threadId: C.ThreadId.make('inherited/other'), itemId: fullItem.id },
    caller.signal), /ITEM_SCOPE/u)
  assert.equal(f.counts().itemCalls, 0)
  const pending = f.port.readItem({ threadId: fullItem.threadId, itemId: fullItem.id }, caller.signal)
  caller.abort()
  assert.equal(f.itemSignal()?.aborted, true)
  f.item.resolve({ item: fullItem })
  await assert.rejects(pending, { name: 'AbortError' })
  f.controller.abort()
  await assert.rejects(f.port.loadEarlier(), /RETIRED/u)
})

test('the same host exposes latest original state, and finite/cache/synchronizing states never enable tools', () => {
  const f = fixture()
  const original = f.port.state
  for (const status of ['empty', 'cached', 'synchronizing', 'deleted'] as const) {
    assert.equal(hasLiveT3ThreadState({ ...original, status }), false)
  }
  assert.equal(hasLiveT3ThreadState({ ...original, status: 'live', data: Option.none() }), false)
  assert.equal(hasLiveT3ThreadState({ ...original, status: 'live', error: Option.some('denied') }), false)
  const live: ThreadState.EnvironmentThreadState = { ...original, status: 'live', sequence: 8 }
  f.state(live)
  assert.equal(f.port.assertCurrent(), live, 'an in-flight page read checks latest same-host state')
  assert.equal(f.port.state, original, 'the published original state is not mutated by a later callback')
  assert.equal(hasLiveT3ThreadState(f.port.assertCurrent()), true)
  f.state({ ...live, status: 'synchronizing' })
  assert.equal(hasLiveT3ThreadState(f.port.assertCurrent()), false)
})
