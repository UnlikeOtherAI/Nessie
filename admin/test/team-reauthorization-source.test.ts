import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import type { MeResponse } from '@nessie/schemas'
import { createAuthSessionApi, createSessionMutationCoordinator, type SessionPayload } from '@nessie/client-core'
import type { AuthSessionContextValue } from '../src/providers/auth-session-context'
import type { AmbientRefreshGateHost } from '../src/providers/ambient-refresh-gate-host'
import { initializeTestLocalization } from './support/localization-assertions'

const target = { organizationId: 'org-target', teamId: 'team-target' }
const session = (userId: string, targetActive = false): SessionPayload => ({
  token: `test-${userId}-${targetActive}`,
  me: { user: { id: userId }, auth: { providerId: 'uoa', providerType: 'uoa' },
    context: { organizationId: 'local-org', teamId: 'local-team', projectId: 'local-project' },
    uoaTeams: [{ ...target, active: targetActive }] } as unknown as MeResponse,
})

const installDom = () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://nessie.works/login' })
  const values = { window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    CustomEvent: dom.window.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true }
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  return { dom, restore: () => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    dom.window.close()
  } }
}

test('target recovery checks the launch source after callback restoration and again when its mutation dequeues', async () => {
  await initializeTestLocalization()
  const { dom, restore } = installDom()
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { useTeamSessionRecovery } = await import('../src/providers/useTeamSessionRecovery')
  const { act, createElement: h } = React
  const meRef = { current: session('account-a').me as MeResponse | null }
  const tokenRef = { current: session('account-a').token as string | null }
  const accountSlotRef = { current: 'slot-a' as string | null }
  const realFetch = globalThis.fetch
  const sent: Array<{ url: string; body: Record<string, unknown>; authorization: string | null }> = []
  const authApi = createAuthSessionApi('https://api.nessie.works')
  let requests = 0
  let refreshes = 0
  let reopened = 0
  const applied: string[] = []
  const coordinator = createSessionMutationCoordinator({
    applySession: payload => {
      meRef.current = payload.me; tokenRef.current = payload.token; applied.push(payload.me.user.id)
    },
    clearSession: () => assert.fail('a different current account must not be cleared'),
    refresh: async () => { refreshes += 1; return session('account-b') },
  })
  let recovery: ReturnType<typeof useTeamSessionRecovery> | undefined
  const Harness = () => {
    recovery = useTeamSessionRecovery({ accountSlotRef, meRef, tokenRef, sessionMutations: coordinator,
      importedSessionTokenRef: { current: null },
      ambientRefreshGate: { reopen: () => { reopened += 1 } } as AmbientRefreshGateHost,
      authApi,
    })
    return null
  }
  const root = createRoot(dom.window.document.body)
  try {
    globalThis.fetch = async (url, init) => {
      requests += 1
      sent.push({ url: String(url), body: JSON.parse(String(init?.body)),
        authorization: new Headers(init?.headers).get('authorization') })
      return Response.json({ data: session('account-a', true) })
    }
    await act(async () => root.render(h(Harness)))
    assert.ok(recovery)
    const exchange = { code: 'code', codeVerifier: 'verifier', providerId: 'uoa', redirectUri: 'https://nessie.works/login' }
    // A different account was restored while the browser was at UOA.
    meRef.current = session('account-b').me
    tokenRef.current = session('account-b').token
    await assert.rejects(recovery.recoveryExchange(exchange, target, 'account-a'))
    assert.equal(meRef.current.user.id, 'account-b')
    assert.deepEqual({ requests, refreshes, reopened, applied },
      { requests: 0, refreshes: 0, reopened: 0, applied: [] })

    // A was still current at enqueue; an earlier queued mutation selects B.
    meRef.current = session('account-a').me
    tokenRef.current = session('account-a').token
    let release: ((payload: SessionPayload) => void) | undefined
    const held = new Promise<SessionPayload>(resolve => { release = resolve })
    const blocker = coordinator.run(() => held)
    const pending = recovery.recoveryExchange(exchange, target, 'account-a')
    const rejected = assert.rejects(pending)
    release?.(session('account-b'))
    await blocker
    await rejected
    assert.equal(meRef.current.user.id, 'account-b')
    assert.deepEqual({ requests, refreshes, reopened, applied }, { requests: 0, refreshes: 0, reopened: 0, applied: ['account-b'] })

    // The same person in a different slot must not exchange a queued code.
    meRef.current = session('account-a').me
    tokenRef.current = session('account-a').token
    const slotHeld = new Promise<SessionPayload>(resolve => { release = resolve })
    const slotBlocker = coordinator.run(() => slotHeld)
    const slotRejected = assert.rejects(recovery.recoveryExchange(exchange, target, 'account-a'))
    accountSlotRef.current = 'slot-b'
    release?.(session('account-a'))
    await slotBlocker
    await slotRejected
    assert.equal(requests, 0)
    assert.equal(applied.pop(), 'account-a') // Only the predecessor applied.

    // Same account with a renewed bearer remains a valid source.
    meRef.current = session('account-a').me
    tokenRef.current = 'renewed-source-bearer'
    await recovery.recoveryExchange(exchange, target, 'account-a')
    assert.deepEqual({ requests, refreshes, reopened, applied }, {
      requests: 1, refreshes: 0, reopened: 1, applied: ['account-b', 'account-a'],
    })
    assert.deepEqual(sent, [{ url: 'https://api.nessie.works/api/auth/session',
      body: { ...exchange, expectedTeam: target }, authorization: 'Bearer renewed-source-bearer' }])

    // A shared-entry recovery must carry the shortcut through the real API serializer.
    // This assertion catches a dropped flag between callback completion and the wire.
    await recovery.recoveryExchange({ ...exchange, activeTeamHandoff: true }, target, 'account-a')
    assert.deepEqual(sent[1], { url: 'https://api.nessie.works/api/auth/session',
      body: { ...exchange, expectedTeam: target, activeTeamHandoff: true },
      authorization: 'Bearer test-account-a-true' })
    assert.equal(reopened, 2)
  } finally {
    await act(async () => root.unmount())
    globalThis.fetch = realFetch
    restore()
  }
})

test('an unclaimed stale callback cannot clear the newer return, publish failure, or navigate', async () => {
  await initializeTestLocalization()
  const { dom, restore } = installDom()
  const React = await import('react')
  const { act, createElement: h } = React
  const { createRoot } = await import('react-dom/client')
  const { AuthSessionContext } = await import('../src/providers/auth-session-context')
  const { ExternalAuthProvider } = await import('../src/providers/ExternalAuthProvider')
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
  const queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } })
  const { useExternalAuthNavigation } = await import('../src/providers/external-auth-navigation')
  const { beginExternalAuth, clearPendingExternalAuth, readPendingExternalAuth } = await import('../src/lib/pkce')
  const { forgetTenantReturn, rememberTenantReturn, readTenantReturn } = await import('../src/lib/tenant-return')
  const realFetch = globalThis.fetch
  const navigated: string[] = []
  let failures = 0
  let exchanges = 0
  const navigation: { current: ReturnType<typeof useExternalAuthNavigation> } = { current: null }
  const Harness = () => {
    const value = useExternalAuthNavigation()
    navigation.current = value
    React.useEffect(() => value?.registerNavigate(path => navigated.push(path)), [value])
    return null
  }
  const context = { sessionState: 'authenticated',
    addAccount: async () => { exchanges += 1 }, login: async () => { exchanges += 1 },
    recoveryExchange: async () => { exchanges += 1; return session('account-a', true) },
  } as unknown as AuthSessionContextValue
  const root = createRoot(dom.window.document.body)
  const onFailure = () => { failures += 1 }
  dom.window.addEventListener('nessie:native-external-auth', onFailure)
  try {
    globalThis.fetch = async (url) => Response.json({ data: String(url).includes('/api/hosts/resolve')
      ? { kind: null } : { authorizeUrl: 'https://uoa.example/auth' } })
    clearPendingExternalAuth()
    await beginExternalAuth({ providerId: 'uoa', targetTeam: target, sourceUserId: 'account-a',
      origin: 'https://nessie.works', redirectUri: 'https://nessie.works/login', theme: 'light' })
    const pending = readPendingExternalAuth()
    assert.ok(pending)
    const tenantReturn = 'https://target.nessie.works/team/channels'
    rememberTenantReturn(tenantReturn)
    await act(async () => root.render(h(QueryClientProvider, { client: queryClient },
      h(AuthSessionContext.Provider, { value: context }, h(ExternalAuthProvider, null, h(Harness))))))
    assert.ok(navigation.current)
    await act(async () => {
      navigation.current?.handleWebLocation('https://nessie.works/login?code=old&state=old-state', 'https://nessie.works')
      await new Promise(resolve => setTimeout(resolve, 0))
    })
    assert.deepEqual(readPendingExternalAuth(), pending)
    assert.equal(readTenantReturn(), tenantReturn)
    assert.deepEqual(navigated, [])
    assert.equal(failures, 0)
    assert.equal(exchanges, 0)
    assert.equal(dom.window.document.querySelector('[role="alert"]'), null)
    // Matching cancellation still owns terminal cleanup and never exchanges or alerts.
    await act(async () => {
      navigation.current?.handleWebLocation(`https://nessie.works/login?error=access_denied&state=${pending.state}`, 'https://nessie.works')
      await new Promise(resolve => setTimeout(resolve, 0))
    })
    assert.equal(readPendingExternalAuth(), null)
    assert.equal(readTenantReturn(), null)
    assert.deepEqual(navigated, ['/channels'])
    assert.equal(failures, 1)
    assert.equal(exchanges, 0)
    assert.equal(dom.window.document.querySelector('[role="alert"]'), null)
    // A newer entry can own its return before it has reserved PKCE state.
    rememberTenantReturn(tenantReturn)
    await act(async () => {
      navigation.current?.handleWebLocation('https://nessie.works/login?code=unclaimed-entry&state=expired', 'https://nessie.works')
      await new Promise(resolve => setTimeout(resolve, 0))
    })
    assert.equal(readTenantReturn(), tenantReturn)
    assert.deepEqual(navigated, ['/channels'])
    assert.equal(failures, 1)
    // With no current launch or return, an expired link stops waiting cleanly with no alert.
    forgetTenantReturn()
    await act(async () => {
      navigation.current?.handleWebLocation('https://nessie.works/login?code=orphan&state=expired', 'https://nessie.works')
      await new Promise(resolve => setTimeout(resolve, 0))
    })
    assert.deepEqual(navigated, ['/channels', '/login'])
    assert.equal(failures, 2)
    assert.equal(exchanges, 0)
    assert.equal(dom.window.document.querySelector('[role="alert"]'), null)
  } finally {
    await act(async () => root.unmount())
    clearPendingExternalAuth()
    queryClient.clear()
    globalThis.fetch = realFetch
    restore()
  }
})


for (const method of ['switchContext', 'switchUoaTeam'] as const) {
  for (const change of ['user', 'slot', 'import', 'logout', 'invalidate', 'rotate'] as const) {
    test(`${method} checks ${change} after a serialized predecessor`, async () => {
      await initializeTestLocalization()
      const { dom, restore } = installDom()
      const { act, createElement: h } = await import('react')
      const { createRoot } = await import('react-dom/client')
      const { useTeamSessionRecovery } = await import('../src/providers/useTeamSessionRecovery')
      const meRef = { current: session('account-a').me as MeResponse | null }
      const tokenRef = { current: 'original' as string | null }
      const accountSlotRef = { current: 'slot-a' as string | null }
      const importedSessionTokenRef = { current: null as string | null }
      const applied: string[] = []
      const coordinator = createSessionMutationCoordinator({
        applySession: payload => {
          meRef.current = payload.me
          tokenRef.current = payload.token
          applied.push(payload.token)
        },
        clearSession: () => { meRef.current = null; tokenRef.current = null },
        refresh: async () => assert.fail('source rejection must not refresh'),
      })
      const authApi = createAuthSessionApi('https://api.nessie.works')
      const realFetch = globalThis.fetch
      const sent: Array<string | null> = []
      globalThis.fetch = async (_url, init) => {
        sent.push(new Headers(init?.headers).get('authorization'))
        return Response.json({ data: session('account-a', true) })
      }
      let recovery: ReturnType<typeof useTeamSessionRecovery> | undefined
      const Harness = () => {
        recovery = useTeamSessionRecovery({ accountSlotRef, meRef, tokenRef, importedSessionTokenRef,
          sessionMutations: coordinator, authApi,
          ambientRefreshGate: { reopen: () => undefined } as AmbientRefreshGateHost })
        return null
      }
      const root = createRoot(dom.window.document.body)
      try {
        await act(async () => root.render(h(Harness)))
        assert.ok(recovery)
        let release!: (payload: SessionPayload) => void
        let started!: () => void
        const entered = new Promise<void>(resolve => { started = resolve })
        const held = new Promise<SessionPayload>(resolve => { release = resolve })
        const predecessor = coordinator.run(() => { started(); return held })
        await entered
        const pending = method === 'switchContext'
          ? recovery.switchContext({ organizationId: 'local-org', projectId: 'local-project', teamId: 'local-target' })
          : recovery.switchUoaTeam(target)
        const outcome = change === 'rotate' ? pending : assert.rejects(pending)
        let invalidated: Promise<void> | undefined
        if (change === 'slot') accountSlotRef.current = 'slot-b'
        if (change === 'import') importedSessionTokenRef.current = 'newest'
        if (change === 'invalidate') invalidated = coordinator.invalidate()
        if (change === 'logout') invalidated = coordinator.terminate(() => undefined)
        release({ ...session(change === 'user' ? 'account-b' : 'account-a'), token: 'newest' })
        await predecessor.catch(() => undefined)
        await invalidated
        await outcome
        assert.deepEqual(sent, change === 'rotate' ? ['Bearer newest'] : [])
        assert.equal(applied.includes('test-account-a-true'), change === 'rotate')
      } finally {
        await act(async () => root.unmount())
        globalThis.fetch = realFetch
        restore()
      }
    })
  }
}
