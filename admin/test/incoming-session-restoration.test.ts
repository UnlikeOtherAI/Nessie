import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer, type ServerResponse } from 'node:http'
import { createSessionMutationCoordinator, type SessionPayload } from '@nessie/client-core'

import { isBuildFreshnessReloadDeferred } from '../src/lib/build-freshness'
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
  let terminalStarts = 0
  const gate: AmbientRefreshGateHost = {
    ref, isBlocked: () => ref.current,
    blockLocal: () => { ref.current = true },
    onTerminalStart: () => { terminalStarts += 1; ref.current = true }, onTerminal: () => undefined,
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
  const exchanges: unknown[] = []
  return {
    host: { ambientRefreshGate: gate, clearSession, onConsumed: consume, queryClient, sessionMutations: coordinator,
      // No landing entry or handoff exchanges a code; a sign-in arriving on a team address does.
      signIn: async (input: unknown): Promise<SessionPayload> => { exchanges.push(input); return payload } },
    applied, seeded, exchanges, get clears() { return clears }, get ambientCalls() { return ambientCalls },
    get terminalStarts() { return terminalStarts },
  }
}

const arrivingSignIn = {
  kind: 'sign-in' as const, code: 'code-1', redirectUri: 'https://acme.nessie.works/design/login',
  signIn: { codeVerifier: 'verifier-1', cookieDomain: 'nessie.works', providerId: 'uoa', state: 'state-1',
    organizationId: 'org-1', theme: 'ocean', locale: 'cs' },
  cleanPath: '/design/channels',
}

test('a sign-in arriving on a team address cleans the address, exchanges its code and seeds the team', async t => {
  const order: string[] = []
  const state = fixture(path => { order.push(`clean ${path}`) })
  const restore = createIncomingSessionRestoration(arrivingSignIn)
  assert.equal(restore.kind, 'sign-in')
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('the exchange is the host sign-in, not a fetch here') })
  const location = { hostname: 'acme.nessie.works', origin: 'https://acme.nessie.works' }
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location } })
  try {
    state.host.signIn = async (input: unknown) => {
      order.push('exchange')
      state.exchanges.push(input)
      return { ...payload, tenantTeam: { externalOrgId: 'org-1', externalTeamId: 'team-1' }, tenantTeamPath: '/design' }
    }
    await restore.restore(state.host)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
  assert.deepEqual(order, ['clean /design/channels', 'exchange'], 'the code leaves the address before it is spent')
  assert.deepEqual(state.exchanges, [{
    code: 'code-1', codeVerifier: 'verifier-1', providerId: 'uoa',
    redirectUri: 'https://acme.nessie.works/design/login', organizationId: 'org-1', theme: 'ocean', locale: 'cs',
  }])
  assert.equal(state.applied.length, 1)
  assert.deepEqual(state.seeded.map(({ key, value, appliedBefore }) => ({ key, value, appliedBefore })), [{
    key: ['tenant-host', 'acme.nessie.works', 'team', 'design'],
    value: { team: { externalOrgId: 'org-1', externalTeamId: 'team-1' } },
    appliedBefore: 0,
  }])
  assert.equal(restore.isPending(), false)
  assert.equal(state.host.ambientRefreshGate.isBlocked(), false)
  await restore.restore(state.host)
  assert.equal(state.exchanges.length, 1, 'a spent code is never exchanged again')
})

test('a refused code ends the entry signed out, without waking a saved account', async () => {
  const { AuthSessionApiError } = await import('@nessie/client-core')
  for (const status of [400, 401, 403]) {
    const state = fixture()
    const restore = createIncomingSessionRestoration(arrivingSignIn)
    state.host.signIn = async () => { throw new AuthSessionApiError('refused', 'EXTERNAL_AUTH_FAILED', status) }
    await restore.restore(state.host)
    assert.equal(state.clears, 1)
    assert.equal(state.applied.length, 0)
    assert.equal(restore.isPending(), false)
    assert.equal(state.host.ambientRefreshGate.isBlocked(), true)
    assert.equal(state.ambientCalls, 0)
  }
})

test('an exchange that did not answer stays pending for another attempt with the same code', async () => {
  const state = fixture()
  const restore = createIncomingSessionRestoration(arrivingSignIn)
  let attempts = 0
  state.host.signIn = async (input: unknown) => {
    state.exchanges.push(input)
    if (++attempts === 1) throw new TypeError('offline')
    return payload
  }
  await assert.rejects(restore.restore(state.host), /offline/)
  assert.equal(restore.isPending(), true)
  assert.equal(state.clears, 0)
  await restore.restore(state.host)
  assert.equal(state.exchanges.length, 2)
  assert.deepEqual(state.exchanges[0], state.exchanges[1])
  assert.deepEqual(state.applied, [payload])
})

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
  let restore: ReturnType<typeof createIncomingSessionRestoration> | null = null
  try {
    const state = fixture()
    restore = createIncomingSessionRestoration({ kind: 'handoff', proof: 'short-proof', cleanPath: '/design/channels' })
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
    await restore.restore(state.host)
    await restore.restore(state.host)
    assert.equal(urls.length, 2, 'early retry preserves automatic recovery; navigation then retires it')
    assert.match(urls[1], /\/api\/hosts\/resolve\?host=acme.nessie.works$/)
    assert.equal(assigned, `https://nessie.works${incoming.cleanPath}`)
    await restore.retry(state.host)
    assert.equal(urls.length, 3, 'explicit recovery remains available if navigation did not complete')
    assert.equal(state.applied.length, 0)
  } finally {
    restore?.dispose()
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


test('repeated retry cancels stalled canonical lookup headers and bodies without late redirects',
  { timeout: 15_000 }, async t => {
    let now = 1_000
    t.mock.method(Date, 'now', () => now)
    const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
    const originalFetch = globalThis.fetch
    try {
      for (const stalledAt of ['headers', 'body']) {
        const assigned: string[] = []
        Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: {
          origin: 'https://acme.nessie.works', hostname: 'acme.nessie.works',
          assign: (href: string) => { assigned.push(href) },
        } } })
        let lookupCount = 0
        const held: ServerResponse[] = []
        let started: (() => void) | undefined
        const nextLookup = () => new Promise<void>(resolve => { started = resolve })
        const announce = () => { const notify = started; started = undefined; notify?.() }
        const server = createServer((request, answer) => {
          if (request.url === '/api/auth/refresh') {
            answer.writeHead(429, { 'content-type': 'application/json', 'retry-after': '137' })
            answer.end('{}')
            return
          }
          lookupCount += 1
          assert.equal(request.url, '/api/hosts/resolve?host=acme.nessie.works')
          assert.equal(request.headers.authorization, undefined)
          if (lookupCount < 3) {
            held.push(answer)
            if (stalledAt === 'body') {
              answer.writeHead(200, { 'content-type': 'application/json' })
              answer.write('{"data":')
            } else announce()
            return
          }
          answer.writeHead(200, { 'content-type': 'application/json' })
          answer.end(JSON.stringify({ data: { signInOrigin: 'https://nessie.works' } }))
        })
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
        const address = server.address()
        assert.ok(address && typeof address !== 'string')
        const base = 'http://127.0.0.1:' + address.port
        const mockedFetch = t.mock.method(globalThis, 'fetch', async (url, init) => {
          assert.ok(init?.signal, 'the lifecycle owns every renewal transport')
          const result = await originalFetch(new URL(String(url), base), init)
          if (String(url).includes('/hosts/resolve') && stalledAt === 'body') {
            const readBody = result.json.bind(result)
            result.json = () => { announce(); return readBody() }
          }
          return result
        })
        let restore: ReturnType<typeof createIncomingSessionRestoration> | null = null
        try {
          const state = fixture()
          const cleanPath = '/design/channels?thread=two#message-three'
          restore = createIncomingSessionRestoration({ kind: 'handoff', proof: 'short-proof', cleanPath })
          await assert.rejects(restore.restore(state.host), { status: 429 })
          await assert.rejects(restore.retry(state.host), { status: 429 })
          assert.equal(lookupCount, 0, 'manual retry cannot bypass the cooldown')
          now += 137_000
          const firstStarted = nextLookup()
          const first = assert.rejects(restore.restore(state.host), { name: 'AbortError' })
          await firstStarted
          const secondStarted = nextLookup()
          const second = assert.rejects(restore.retry(state.host), { name: 'AbortError' })
          await secondStarted
          await restore.retry(state.host)
          await Promise.all([first, second])
          await restore.restore(state.host)
          assert.equal(lookupCount, 3, 'each click replaces the previous stalled lookup')
          // Even when retired servers finish later, only the replacement may navigate.
          for (const answer of held) answer.end(stalledAt === 'body'
            ? '{"signInOrigin":"https://retired.example"}}'
            : '{"data":{"signInOrigin":"https://retired.example"}}')
          await new Promise<void>(resolve => setImmediate(resolve))
          assert.deepEqual(assigned, [
            'https://nessie.works/login?return=' + encodeURIComponent('https://acme.nessie.works' + cleanPath),
          ])
          assert.equal(restore.isPending(), true, 'source navigation does not admit a local session')
          assert.equal(state.host.ambientRefreshGate.isBlocked(), true)
          assert.equal(state.ambientCalls, 0)
          assert.deepEqual(state.applied, [])
          assert.deepEqual(state.seeded, [])
        } finally {
          restore?.dispose()
          mockedFetch.mock.restore()
          server.closeAllConnections()
          await new Promise<void>(resolve => server.close(() => resolve()))
        }
      }
    } finally {
      if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow)
      else Reflect.deleteProperty(globalThis, 'window')
    }
  })

test('incoming handoff blocks ambient refresh tab-locally without persisting a terminal marker', async t => {
  const state = fixture()
  const restore = createIncomingSessionRestoration({
    kind: 'handoff', proof: 'short-proof', cleanPath: '/design/channels',
  })
  let requests = 0
  t.mock.method(globalThis, 'fetch', async () => {
    requests += 1
    if (requests === 1) return new Response('Bad Gateway', { status: 502 })
    return response()
  })

  try {
    await assert.rejects(restore.restore(state.host), { status: 502 })
    assert.equal(state.host.ambientRefreshGate.isBlocked(), true)
    assert.equal(state.terminalStarts, 0, 'must never persist origin-wide ambient-refresh-blocked')
    assert.equal(isBuildFreshnessReloadDeferred({ search: '', hash: '' }), true,
      'must defer build-freshness reloads while proof is pending retry in memory')

    await restore.restore(state.host)
    assert.deepEqual(state.applied, [payload])
    assert.equal(state.terminalStarts, 0)
    assert.equal(state.host.ambientRefreshGate.isBlocked(), false)
    assert.equal(isBuildFreshnessReloadDeferred({ search: '', hash: '' }), false)
  } finally {
    restore.dispose()
  }
})

test('a 401 HANDOFF_INVALID after a deploy 502/503 or network outage renews the handoff instead of clearing the session', async t => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  for (const transient of ['503', 'network'] as const) {
    const assigned: string[] = []
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: {
      origin: 'https://acme.nessie.works', hostname: 'acme.nessie.works',
      assign: (href: string) => { assigned.push(href) },
    } } })
    const state = fixture()
    const restore = createIncomingSessionRestoration({
      kind: 'handoff', proof: 'expired-during-deploy', cleanPath: '/design/channels',
    })
    const urls: string[] = []
    const mock = t.mock.method(globalThis, 'fetch', async (url) => {
      urls.push(String(url))
      if (urls.length === 1) {
        if (transient === 'network') throw new TypeError('Failed to fetch')
        return new Response('Service Unavailable', { status: 503 })
      }
      if (urls.length === 2) {
        return new Response(JSON.stringify({
          error: { code: 'HANDOFF_INVALID', message: 'Sign in again to open this team address.' },
        }), { status: 401, headers: { 'content-type': 'application/json' } })
      }
      return new Response(JSON.stringify({ data: { signInOrigin: 'https://nessie.works' } }), {
        status: 200, headers: { 'content-type': 'application/json' },
      })
    })
    try {
      await assert.rejects(restore.restore(state.host))
      assert.equal(state.clears, 0)
      assert.equal(restore.isPending(), true)

      await restore.restore(state.host)
      assert.equal(state.clears, 0, 'expired handoff after transient outage must not wipe the session')
      assert.equal(restore.isPending(), true)
      assert.equal(restore.canRestoreAutomatically(), false)
      assert.match(urls[2] ?? '', /\/api\/hosts\/resolve\?host=acme\.nessie\.works$/)
      assert.deepEqual(assigned, [
        'https://nessie.works/login?return=' + encodeURIComponent('https://acme.nessie.works/design/channels'),
      ])
    } finally {
      restore.dispose()
      mock.mock.restore()
      if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow)
      else Reflect.deleteProperty(globalThis, 'window')
    }
  }
})

test('a 401 HANDOFF_INVALID on the first attempt without prior transient failures still clears the session', async t => {
  const state = fixture()
  const restore = createIncomingSessionRestoration({
    kind: 'handoff', proof: 'invalid-proof', cleanPath: '/design/channels',
  })
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({
    error: { code: 'HANDOFF_INVALID', message: 'Sign in again to open this team address.' },
  }), { status: 401, headers: { 'content-type': 'application/json' } }))
  try {
    await restore.restore(state.host)
    assert.equal(state.clears, 1)
    assert.equal(restore.isPending(), false)
    assert.equal(state.terminalStarts, 0)
  } finally {
    restore.dispose()
  }
})
