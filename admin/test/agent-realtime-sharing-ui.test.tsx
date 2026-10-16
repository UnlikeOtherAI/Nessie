import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import type { AuthSessionContextValue } from '../src/providers/auth-session-context.js'

/** Actual shell/dashboard hook composition; the transport and query client are real owners. */
test('one broadcast causes one shared cache refresh while both legitimate subscribers stay connected', async (t) => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://app.example' })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  type Listener = (event: unknown) => void
  const sockets: FixtureSocket[] = []
  class FixtureSocket {
    static CONNECTING = 0
    static OPEN = 1
    readyState = 0
    private listeners = new Map<string, Set<Listener>>()
    constructor(readonly url: string) { sockets.push(this) }
    addEventListener(type: string, listener: Listener) {
      const listeners = this.listeners.get(type) ?? new Set<Listener>()
      listeners.add(listener); this.listeners.set(type, listeners)
    }
    removeEventListener(type: string, listener: Listener) { this.listeners.get(type)?.delete(listener) }
    send() { /* the existing transport owns subscription union; no protocol override */ }
    close() { if (this.readyState === 3) return; this.readyState = 3; this.emit('close', {}) }
    emit(type: string, value: unknown) { for (const listener of this.listeners.get(type) ?? []) listener(value) }
    accept() { this.readyState = 1; this.emit('open', {}) }
    deliver(value: unknown) { this.emit('message', { data: JSON.stringify(value) }) }
  }
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, navigator: dom.window.navigator, WebSocket: FixtureSocket,
    IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const React = await import('react')
  const { act, createElement: h } = React
  const oldReact = Object.getOwnPropertyDescriptor(globalThis, 'React')
  Object.defineProperty(globalThis, 'React', { configurable: true, writable: true, value: React })
  const { createRoot } = await import('react-dom/client')
  const { QueryClient, QueryClientProvider, QueryObserver } = await import('@tanstack/react-query')
  const { ApiClientProvider, createApiClient } = await import('@nessie/client-core')
  const { AuthSessionContext } = await import('../src/providers/auth-session-context.js')
  const { useAgentRealtime } = await import('../src/facades/agents/realtime.js')
  const { DashboardRealtimeProvider, useDashboardRealtime } =
    await import('../src/components/features/dashboards/DashboardRealtimeProvider.js')
  const { activateTeamContent, retireTeamContent } = await import('../src/lib/team-content-context.js')
  const { projectKeys } = await import('../src/facades/projects/keys.js')
  const { makeMe } = await import('../e2e/live-entitlements/data.js')
  const me = makeMe('member')
  const unused = async (): Promise<never> => { throw new Error('This test never performs an auth operation') }
  const session: AuthSessionContextValue = {
    addAccount: unused, admission: { admitted: () => undefined, refused: unused }, applyMeResponse: unused,
    bootstrap: unused, bootstrapState: null, devLogin: unused, redeemLoginCode: unused,
    listSignedInAccounts: unused, login: unused, logout: unused, me,
    readCurrentToken: () => 'fixture-token', reconcileSession: unused, recoveryExchange: unused,
    refreshAccessToken: unused, refreshSession: unused, setUoaLocale: unused, sessionMode: 'renewable',
    sessionState: 'authenticated', signedOutReason: null, switchAccount: unused,
    switchContext: unused, switchUoaTeam: unused, token: 'fixture-token',
  }
  const projectId = '70000000-0000-4000-8000-000000000081'
  const dashboardId = '70000000-0000-4000-8000-000000000082'
  const key = projectKeys.boards(projectId)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  const api = createApiClient({ baseUrl: dom.window.location.origin, token: session.token })
  const attempts: { aborted: boolean; finish: () => void }[] = []
  client.setQueryData(key, [])
  const observer = new QueryObserver(client, { queryKey: key,
    queryFn: ({ signal }) => new Promise<never[]>((resolve) => {
    const attempt = { aborted: false, finish: () => resolve([]) }
    signal.addEventListener('abort', () => { attempt.aborted = true }, { once: true })
    attempts.push(attempt)
  }) })
  const stop = observer.subscribe(() => undefined)
  let invalidations = 0
  const invalidate = client.invalidateQueries.bind(client)
  client.invalidateQueries = (filters, options) => {
    if (JSON.stringify(filters?.queryKey) === JSON.stringify(key)) invalidations += 1
    return invalidate(filters, options)
  }
  const Shell = () => {
    const state = useAgentRealtime({})
    return h('span', { 'data-shell': true }, state.connectionState)
  }
  const Dashboard = () => h('span', { 'data-dashboard': true }, useDashboardRealtime(dashboardId))
  const root = createRoot(dom.window.document.getElementById('root')!)
  try {
    activateTeamContent({ apiOrigin: dom.window.location.origin, userId: me.user.id,
      organizationId: me.context.organizationId, teamId: me.context.teamId })
    await act(async () => root.render(h(AuthSessionContext.Provider, { value: session },
      h(ApiClientProvider, { client: api },
        h(QueryClientProvider, { client }, h(Shell), h(DashboardRealtimeProvider, null, h(Dashboard)))))))
    assert.equal(sockets.length, 1, 'transport sharing must retain both subscriber scopes on one socket')
    await act(async () => {
      sockets[0]!.accept()
      sockets[0]!.deliver({ type: 'subscribed', scopes: [], snapshot: { agents: [] } })
    })
    assert.equal(dom.window.document.querySelector('[data-shell]')?.textContent, 'connected')
    assert.equal(dom.window.document.querySelector('[data-dashboard]')?.textContent, 'connected')
    await act(async () => sockets[0]!.deliver({ type: 'event', event: 'board.updated',
      ts: new Date().toISOString(), data: { projectId } }))
    await act(async () => t.mock.timers.tick(16))
    const observed = { invalidations, attempted: attempts.length,
      aborted: attempts.filter((attempt) => attempt.aborted).length }
    for (const attempt of attempts) attempt.finish()
    await act(async () => { await Promise.resolve() })
    // Frozen pre-fix execution at 5329d3b74a observed 2 invalidations,
    // 2 query-function attempts and 1 abort for these same two subscribers.
    assert.deepEqual(observed, { invalidations: 1, attempted: 1, aborted: 0 })
  } finally {
    for (const attempt of attempts) attempt.finish()
    await act(async () => root.unmount())
    stop(); client.clear(); retireTeamContent(); dom.window.close()
    t.mock.timers.reset()
    if (oldReact) Object.defineProperty(globalThis, 'React', oldReact)
    else Reflect.deleteProperty(globalThis, 'React')
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
  }
})
