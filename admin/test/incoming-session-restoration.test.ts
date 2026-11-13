import assert from 'node:assert/strict'
import test from 'node:test'
import { createSessionMutationCoordinator, type SessionPayload } from '@nessie/client-core'

import { createIncomingSessionRestoration } from '../src/providers/incoming-session-restoration'
import { restorationRetryDelay } from '../src/providers/useSessionRestoration'
import type { AmbientRefreshGateHost } from '../src/providers/ambient-refresh-gate-host'

const target = 'https://acme.nessie.works/design/channels'
const incoming = { kind: 'landing-entry' as const, selector: 'purpose-bound-selector', target,
  cleanPath: `/login?return=${encodeURIComponent(target)}` }
const payload: SessionPayload = { token: 'selected-account-token', accountSlot: '0123456789abcdef',
  me: {} as SessionPayload['me'] }
const response = (status = 200) => new Response(JSON.stringify(status === 200
  ? { data: payload } : { error: { code: 'ENTRY_REFUSED', message: 'Entry refused' } }), {
  status, headers: { 'content-type': 'application/json', 'retry-after': '137' },
})

const fixture = (consume: (path: string) => void | Promise<void> = () => undefined) => {
  const ref = { current: false }
  const applied: SessionPayload[] = []
  let clears = 0
  let ambientCalls = 0
  const gate: AmbientRefreshGateHost = {
    ref, isBlocked: () => ref.current,
    onTerminalStart: () => { ref.current = true }, onTerminal: () => undefined,
    reopen: () => { ref.current = false }, followPeerSignIn: () => undefined,
  }
  const clearSession = async () => { clears += 1 }
  const seeded: Array<{ key: readonly unknown[]; value: unknown; appliedBefore: number }> = []
  const queryClient = { setQueryData: (key: readonly unknown[], value: unknown) => {
    seeded.push({ key, value, appliedBefore: applied.length })
    return value
  } }
  const coordinator = createSessionMutationCoordinator({
    applySession: next => { applied.push(next) }, clearSession,
    isAmbientRefreshBlocked: gate.isBlocked,
    refresh: async () => { ambientCalls += 1; return null },
  })
  return {
    host: { ambientRefreshGate: gate, clearSession, onConsumed: consume, queryClient, sessionMutations: coordinator },
    applied, seeded, get clears() { return clears }, get ambientCalls() { return ambientCalls },
  }
}

test('entry strips the fragment before its cookie-only request and adopts the exact returned account once', async t => {
  let release!: () => void
  const removed = new Promise<void>(resolve => { release = resolve })
  const state = fixture(async path => { assert.equal(path, incoming.cleanPath); await removed })
  const restore = createIncomingSessionRestoration(incoming)
  let requests = 0
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests += 1
    assert.equal(String(url), '/api/auth/refresh')
    assert.equal(init?.credentials, 'include')
    assert.deepEqual(init?.headers, { 'content-type': 'application/json' })
    assert.deepEqual(JSON.parse(String(init?.body)), { landingEntry: incoming.selector, landingTarget: target })
    return response()
  })
  const first = restore.restore(state.host)
  assert.equal(restore.restore(state.host), first, 'effect replay shares the same pending attempt')
  assert.equal(state.host.ambientRefreshGate.isBlocked(), true)
  assert.equal(restore.isPending(), true)
  assert.equal(requests, 0, 'cleanup has not committed yet')
  release()
  await first
  await restore.restore(state.host)
  assert.equal(requests, 1)
  assert.deepEqual(state.applied, [payload])
  assert.equal(state.host.ambientRefreshGate.isBlocked(), false)
  assert.equal(restore.isPending(), false)
  assert.equal(state.clears, 0)
  assert.equal(state.ambientCalls, 0)
})

test('a throttled landing entry retries the same selector after Retry-After, without a tenant-handoff renewal', async t => {
  let now = 1_000
  t.mock.method(Date, 'now', () => now)
  const state = fixture()
  const restore = createIncomingSessionRestoration(incoming)
  const bodies: unknown[] = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(String(url), '/api/auth/refresh', 'a landing selector does not visit /hosts/resolve to renew')
    bodies.push(JSON.parse(String(init?.body)))
    return response(bodies.length === 1 ? 429 : 200)
  })
  let limited: unknown
  try { await restore.restore(state.host) } catch (error) { limited = error }
  assert.equal(restorationRetryDelay(0, limited), 137_000)
  assert.equal(restore.isPending(), true)
  assert.equal(state.host.ambientRefreshGate.isBlocked(), true)
  assert.equal(state.clears, 0)
  await assert.rejects(restore.retry(state.host), { status: 429 })
  assert.equal(bodies.length, 1, 'the button cannot bypass Retry-After')
  now += 137_000
  await restore.retry(state.host)
  assert.deepEqual(bodies, [
    { landingEntry: incoming.selector, landingTarget: target },
    { landingEntry: incoming.selector, landingTarget: target },
  ])
  assert.deepEqual(state.applied, [payload])
  assert.equal(state.ambientCalls, 0)
})

test('terminal entry failures fence the saved account and never try an ambient cookie', async t => {
  for (const status of [400, 401, 403]) {
    const state = fixture()
    const restore = createIncomingSessionRestoration(incoming)
    const mock = t.mock.method(globalThis, 'fetch', async () => response(status))
    await restore.restore(state.host)
    await restore.restore(state.host)
    assert.equal(mock.mock.callCount(), 1)
    assert.equal(state.clears, 1)
    assert.equal(state.applied.length, 0)
    assert.equal(restore.isPending(), false)
    assert.equal(state.host.ambientRefreshGate.isBlocked(), true)
    await assert.rejects(state.host.sessionMutations.refresh(), /ambient refresh is blocked/)
    assert.equal(state.ambientCalls, 0)
    mock.mock.restore()
  }
})

test('a transport failure keeps entry pending and permits only another explicit attempt', async t => {
  const state = fixture()
  const restore = createIncomingSessionRestoration(incoming)
  let requests = 0
  t.mock.method(globalThis, 'fetch', async () => {
    if (++requests === 1) throw new TypeError('offline')
    return response()
  })
  await assert.rejects(restore.restore(state.host), /offline/)
  assert.equal(restore.isPending(), true)
  assert.equal(state.clears, 0)
  assert.equal(state.host.ambientRefreshGate.isBlocked(), true)
  await restore.restore(state.host)
  assert.deepEqual(state.applied, [payload])
  assert.equal(state.ambientCalls, 0)
})

test('a throttled short tenant handoff still returns to its source for a fresh proof', async t => {
  let now = 1_000
  t.mock.method(Date, 'now', () => now)
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  let assigned = ''
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    location: { origin: 'https://acme.nessie.works', hostname: 'acme.nessie.works',
      assign: (href: string) => { assigned = href } },
  } })
  try {
    const state = fixture()
    const restore = createIncomingSessionRestoration({ kind: 'handoff', proof: 'short-proof', cleanPath: '/design/channels' })
    const urls: string[] = []
    t.mock.method(globalThis, 'fetch', async url => {
      urls.push(String(url))
      return urls.length === 1 ? response(429)
        : new Response(JSON.stringify({ data: { signInOrigin: 'https://nessie.works' } }))
    })
    await assert.rejects(restore.restore(state.host), { status: 429 })
    await assert.rejects(restore.retry(state.host), { status: 429 })
    assert.equal(urls.length, 1)
    now += 137_000
    await restore.retry(state.host)
    assert.equal(urls.length, 2)
    assert.match(urls[1], /\/api\/hosts\/resolve\?host=acme.nessie.works$/)
    assert.equal(assigned, `https://nessie.works${incoming.cleanPath}`)
    assert.equal(state.applied.length, 0)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})

test('a path-bound team hint seeds before router bootstrap and refuses a different team path', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    location: { origin: 'https://acme.nessie.works', hostname: 'acme.nessie.works' },
  } })
  const { configureTeamPath } = await import('../src/lib/team-path')
  configureTeamPath('/', null)
  try {
    const tenantTeam = { externalOrgId: 'external-org', externalTeamId: 'design-team' }
    for (const [answer, expected] of [
      [{ ...payload, tenantTeam, tenantTeamPath: '/design' }, [{ key: ['tenant-host', 'acme.nessie.works', 'team', 'design'],
        value: { team: tenantTeam }, appliedBefore: 0 }]],
      [{ ...payload, tenantTeam, tenantTeamPath: '/research' }, []],
      [{ ...payload, tenantTeam, tenantTeamPath: '' }, []],
      [{ ...payload, tenantTeam }, []],
      [payload, []],
      [{ ...payload, tenantTeam: { externalOrgId: 'external-org' } }, []],
    ] as const) {
      const state = fixture()
      const restore = createIncomingSessionRestoration({ kind: 'handoff', proof: 'proof', cleanPath: '/design/channels' })
      const mock = t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ data: answer }), {
        status: 200, headers: { 'content-type': 'application/json' },
      }))
      await restore.restore(state.host)
      assert.deepEqual(state.seeded, expected)
      assert.equal(state.applied.length, 1)
      mock.mock.restore()
    }
  } finally {
    configureTeamPath('/', null)
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})


test('retry cancels a stalled transport and retains the exact incoming account selector after cleanup', async t => {
  for (const entry of [incoming, { kind: 'handoff' as const, proof: 'selected-proof', cleanPath: '/design/channels' }]) {
    const cleaned: string[] = []
    const state = fixture(path => { cleaned.push(path) })
    const restoration = createIncomingSessionRestoration(entry)
    const bodies: unknown[] = []
    let started!: () => void
    const waiting = new Promise<void>(resolve => { started = resolve })
    const mock = t.mock.method(globalThis, 'fetch', async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)))
      if (bodies.length === 1) {
        started()
        await new Promise<void>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
        })
      }
      return response()
    })
    const original = restoration.restore(state.host)
    const cancelled = assert.rejects(original, { name: 'AbortError' })
    await waiting
    assert.deepEqual(cleaned, [entry.cleanPath])
    await restoration.retry(state.host)
    await cancelled
    assert.equal(bodies.length, 2)
    assert.deepEqual(bodies[1], bodies[0])
    assert.deepEqual(state.applied, [payload])
    assert.equal(restoration.isPending(), false)
    assert.equal(state.ambientCalls, 0)
    assert.equal(state.clears, 0)
    mock.mock.restore()
  }
})

test('a response body arriving after cancellation cannot apply or seed the retired attempt', async t => {
  const state = fixture()
  const restoration = createIncomingSessionRestoration(incoming)
  let release!: () => void
  const body = new Promise<void>(resolve => { release = resolve })
  let requested!: () => void
  const started = new Promise<void>(resolve => { requested = resolve })
  let requests = 0
  t.mock.method(globalThis, 'fetch', async () => {
    if (++requests > 1) return response()
    const held = response()
    held.json = async () => { requested(); await body; return { data: { ...payload, token: 'late-token' } } }
    return held
  })
  const original = restoration.restore(state.host)
  const cancelled = assert.rejects(original, { name: 'AbortError' })
  await started
  const retried = restoration.retry(state.host)
  release()
  await Promise.all([cancelled, retried])
  assert.deepEqual(state.applied, [payload])
  assert.equal(state.ambientCalls, 0)
})
