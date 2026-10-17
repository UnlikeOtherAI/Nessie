import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import type { AuthSessionContextValue } from '../src/providers/auth-session-context'

test('the global shell keeps one recipient invalidation with one or two summary readers and closed rows', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://app.example' })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, navigator: dom.window.navigator, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const React = await import('react')
  const oldReact = Object.getOwnPropertyDescriptor(globalThis, 'React')
  Object.defineProperty(globalThis, 'React', { configurable: true, writable: true, value: React })
  const { act, createElement: h } = React
  const { createRoot } = await import('react-dom/client')
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
  const { ApiClientProvider, createApiClient } = await import('@nessie/client-core')
  const { AuthSessionContext } = await import('../src/providers/auth-session-context')
  const { useAlertEvents, useAlerts, useAttentionSummary } = await import('../src/facades/alerts/hooks')
  const { alertKeys } = await import('../src/facades/alerts/keys')
  const { activateTeamContent, retireTeamContent } = await import('../src/lib/team-content-context')
  const { makeMe } = await import('../e2e/live-entitlements/data.js')
  const me = makeMe('member')
  const unused = async (): Promise<never> => { throw new Error('No authentication mutation is part of this test') }
  const session: AuthSessionContextValue = {
    addAccount: unused, admission: { admitted: () => undefined, refused: unused }, applyMeResponse: unused,
    bootstrap: unused, bootstrapState: null, devLogin: unused, redeemLoginCode: unused,
    listSignedInAccounts: unused, login: unused, logout: unused, me, readCurrentToken: () => 'fixture-token',
    reconcileSession: unused, recoveryExchange: unused, refreshAccessToken: unused, refreshSession: unused,
    setUoaLocale: unused, sessionMode: 'renewable', sessionState: 'authenticated', signedOutReason: null,
    switchAccount: unused, switchContext: unused, switchUoaTeam: unused, token: 'fixture-token',
  }
  const originalFetch = globalThis.fetch
  const settle = async (ready: () => boolean) => {
    for (let attempt = 0; attempt < 100 && !ready(); attempt += 1) {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
    }
    assert.ok(ready(), 'event-driven read must settle without advancing the 15-second poll')
  }
  const api = createApiClient({ baseUrl: dom.window.location.origin, token: session.token })
  try {
    activateTeamContent({ apiOrigin: dom.window.location.origin, userId: me.user.id,
      organizationId: me.context.organizationId, teamId: me.context.teamId })
    for (const readers of [1, 2]) {
      let stream!: ReadableStreamDefaultController<Uint8Array>
      let streamReads = 0
      let summaryReads = 0
      let rowReads = 0
      let unread = 1
      globalThis.fetch = async (input, init) => {
        const path = new URL(input instanceof Request ? input.url : String(input), dom.window.location.origin).pathname
        if (path === '/api/events/stream') {
          streamReads += 1
          return new Response(new ReadableStream<Uint8Array>({ start(controller) {
            stream = controller
            init?.signal?.addEventListener('abort', () => controller.error(new Error('Retired test stream')), { once: true })
          } }), { headers: { 'content-type': 'text/event-stream' } })
        }
        if (path === '/api/alerts') { rowReads += 1; return Response.json({ data: [] }) }
        assert.equal(path, '/api/alerts/summary')
        summaryReads += 1
        return Response.json({ data: { unreadCount: unread, assignedWork: { projects: {}, total: 0 },
          knowledge: { projects: {}, total: 0 } } })
      }
      const client = new QueryClient({ defaultOptions: {
        queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity },
      } })
      let invalidations = 0
      const invalidate = client.invalidateQueries.bind(client)
      client.invalidateQueries = (filters, options) => {
        if (JSON.stringify(filters?.queryKey) === JSON.stringify(alertKeys.all)) invalidations += 1
        return invalidate(filters, options)
      }
      const Summary = () => h('span', { 'data-summary': true }, useAttentionSummary().data?.unreadCount ?? '')
      const Shell = () => {
        useAlertEvents()
        useAlerts({ enabled: false, limit: 8 })
        return h('div', null, ...Array.from({ length: readers }, (_, key) => h(Summary, { key })))
      }
      const root = createRoot(dom.window.document.getElementById('root')!)
      const frame = (userId: string) => stream.enqueue(new TextEncoder().encode(
        `event: alert.created\ndata: ${JSON.stringify({ type: 'event', data: { userId } })}\n\n`,
      ))
      try {
        await act(async () => root.render(h(AuthSessionContext.Provider, { value: session },
          h(ApiClientProvider, { client: api }, h(QueryClientProvider, { client }, h(Shell))))))
        await settle(() => summaryReads === 1 && Boolean(stream)
          && dom.window.document.querySelector('[data-summary]')?.textContent === '1')
        await act(async () => frame('other-recipient'))
        await settle(() => rowReads === 0)
        assert.equal(invalidations, 0)
        assert.equal(summaryReads, 1)
        unread = 2
        await act(async () => frame(me.user.id))
        await settle(() => [...dom.window.document.querySelectorAll('[data-summary]')]
          .every(element => element.textContent === '2'))
        assert.deepEqual({ streamReads, summaryReads, rowReads, invalidations },
          { streamReads: 1, summaryReads: 2, rowReads: 0, invalidations: 1 })
      } finally { await act(async () => root.unmount()); client.clear() }
    }
  } finally {
    globalThis.fetch = originalFetch
    retireTeamContent()
    if (oldReact) Object.defineProperty(globalThis, 'React', oldReact)
    else Reflect.deleteProperty(globalThis, 'React')
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    dom.window.close()
  }
})
