import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import type { AuthSessionContextValue } from '../src/providers/auth-session-context.js'

// Local rendered regression, never a CI unit or real HTTP authority proof.
test('settling held A actions releases their pending state after verified B becomes visible', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: 'https://app.example/channels/70000000-0000-4000-8000-000000000013', pretendToBeVisual: true,
  })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  dom.window.matchMedia = (media) => ({ matches: media.includes('prefers-reduced-motion'), media, onchange: null,
    addListener: () => undefined, removeListener: () => undefined, addEventListener: () => undefined,
    removeEventListener: () => undefined, dispatchEvent: () => true })
  const globals = { window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node,
    HTMLInputElement: dom.window.HTMLInputElement, MutationObserver: dom.window.MutationObserver,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true }
  for (const [key, value] of Object.entries(globals)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const React = await import('react')
  const { act, createElement: h } = React
  const oldReact = Object.getOwnPropertyDescriptor(globalThis, 'React')
  Object.defineProperty(globalThis, 'React', { configurable: true, writable: true, value: React })
  const { createRoot } = await import('react-dom/client')
  const { MemoryRouter } = await import('react-router-dom')
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
  const { ApiClientProvider, createApiClient } = await import('@nessie/client-core')
  const { CallRecordSchema } = await import('@nessie/schemas')
  const { AuthSessionContext } = await import('../src/providers/auth-session-context.js')
  const { FocusModeProvider } = await import('../src/providers/FocusModeProvider.js')
  const { IncomingCallProvider } = await import('../src/providers/IncomingCallProvider.js')
  const { asIncomingCall } = await import('../src/facades/calls/call-presentation.js')
  const { activateTeamContent, retireTeamContent } = await import('../src/lib/team-content-context.js')
  const { forgetEventStreamPosition } = await import('../src/facades/realtime/event-stream.js')
  const { initializeLocalization } = await import('../src/i18n/i18n.js')
  const { makeMe } = await import('../e2e/live-entitlements/data.js')
  await initializeLocalization()
  const me = makeMe('member')
  const unused = async (): Promise<never> => { throw new Error('Unexpected fixture auth operation') }
  const session: AuthSessionContextValue = {
    addAccount: unused, admission: { admitted: () => undefined, refused: unused },
    applyMeResponse: async () => undefined, bootstrap: unused, bootstrapState: null, devLogin: unused,
    redeemLoginCode: unused, listSignedInAccounts: unused, login: unused, logout: unused, me,
    readCurrentToken: () => 'fixture-token', reconcileSession: unused, recoveryExchange: unused,
    refreshAccessToken: unused, refreshSession: unused, setUoaLocale: unused, sessionMode: 'renewable',
    sessionState: 'authenticated', signedOutReason: null, switchAccount: unused,
    switchContext: unused, switchUoaTeam: unused, token: 'fixture-token',
  }
  const call = (suffix: string, expires: number) => CallRecordSchema.parse({
    id: `70000000-0000-4000-8000-0000000000${suffix}`, channelId: '70000000-0000-4000-8000-000000000013',
    channelName: `room ${suffix}`, roomId: null, provider: 'jitsi', meetingUri: `https://meet.example/${suffix}`,
    status: 'ringing', startedById: me.user.id, startedByDisplayName: 'Fixture caller',
    startedAt: new Date().toISOString(), ringExpiresAt: new Date(Date.now() + expires).toISOString(),
    endedAt: null, revision: 1, participants: [],
    invites: [{ userId: me.user.id, displayName: 'Fixture invitee', state: 'ringing', respondedAt: null }],
  })
  const originalFetch = globalThis.fetch
  const preventNavigation = (event: Event) => {
    if (event.target instanceof dom.window.Element && event.target.closest('a')) event.preventDefault()
  }
  dom.window.document.addEventListener('click', preventNavigation)
  const flushUntil = async (condition: () => boolean) => {
    for (let attempt = 0; attempt < 100 && !condition(); attempt += 1) {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)) })
    }
    assert.ok(condition(), 'provider fixture did not reach the expected state')
  }
  try {
    for (const action of ['accept', 'decline'] as const) for (const outcome of ['success', 'error'] as const) {
      const first = call('21', 60_000)
      const second = call('22', 120_000)
      const paths: string[] = []
      let release!: (response: Response) => void
      const held = new Promise<Response>((resolve) => { release = resolve })
      let stream: ReadableStreamDefaultController<Uint8Array> | undefined
      const reply = (data: unknown) => Response.json({ data })
      globalThis.fetch = async (request, options) => {
        const path = new URL(request instanceof Request ? request.url : String(request),
          dom.window.location.origin).pathname
        paths.push(`${options?.method ?? 'GET'} ${path}`)
        if (path === '/api/events/stream') return new Response(new ReadableStream<Uint8Array>({
          start(controller) {
            stream = controller
            options?.signal?.addEventListener('abort', () => {
              try { controller.error(new DOMException('aborted', 'AbortError')) } catch { /* already ended */ }
            }, { once: true })
          },
        }), { status: 200, headers: { 'content-type': 'text/event-stream' } })
        if (path === '/api/calls/incoming') return reply([asIncomingCall(first), asIncomingCall(second)])
        if (path === '/api/auth/me') return reply(me)
        if (path === `/api/calls/${first.id}/${action}`) return held
        if (path === `/api/calls/${second.id}/decline`) return reply({ ...second, status: 'declined' })
        throw new Error(`Unexpected provider request ${path}`)
      }
      const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
      const api = createApiClient({ baseUrl: dom.window.location.origin, token: session.token })
      const root = createRoot(dom.window.document.getElementById('root')!)
      const decline = () => [...dom.window.document.querySelectorAll('button')]
        .find((button) => button.textContent === 'Decline')
      try {
        activateTeamContent({ apiOrigin: dom.window.location.origin, userId: me.user.id,
          organizationId: me.context.organizationId, teamId: me.context.teamId })
        await act(async () => root.render(h(MemoryRouter, { initialEntries: [dom.window.location.pathname] },
          h(AuthSessionContext.Provider, { value: session }, h(ApiClientProvider, { client: api },
            h(QueryClientProvider, { client }, h(FocusModeProvider, null, h(IncomingCallProvider))))))))
        await flushUntil(() => Boolean(dom.window.document.querySelector(`a[href="${first.meetingUri}"]`)))
        assert.equal(paths.filter((path) => path === 'GET /api/calls/incoming').length, 1)
        const control = action === 'accept'
          ? dom.window.document.querySelector<HTMLAnchorElement>(`a[href="${first.meetingUri}"]`)! : decline()!
        await act(async () => control.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true })))
        await flushUntil(() => paths.includes(`POST /api/calls/${first.id}/${action}`))
        assert.equal(decline()?.disabled, true)
        await act(async () => {
          stream!.enqueue(new TextEncoder().encode(`event: call.updated\ndata: ${JSON.stringify({ type: 'event',
            event: 'call.updated', ts: new Date().toISOString(), data: { callId: first.id,
              channelId: first.channelId, status: 'ended', meetingUri: first.meetingUri, revision: 2 } })}\n\n`))
        })
        await flushUntil(() => Boolean(dom.window.document.querySelector(`a[href="${second.meetingUri}"]`)))
        assert.equal(dom.window.document.querySelector(`a[href="${first.meetingUri}"]`), null)
        await act(async () => release(outcome === 'success' ? reply(first)
          : Response.json({ error: { code: 'TEST_FAILURE', message: 'fixture failure' } }, { status: 500 })))
        await flushUntil(() => decline()?.disabled === false)
        assert.ok(dom.window.document.querySelector(`a[href="${second.meetingUri}"]`), `${action}/${outcome} must preserve B`)
        assert.equal(dom.window.document.querySelector(`a[href="${first.meetingUri}"]`), null)
        await act(async () => decline()!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })))
        await flushUntil(() => paths.includes(`POST /api/calls/${second.id}/decline`))
      } finally {
        release(reply(first))
        await act(async () => root.unmount())
        retireTeamContent()
        forgetEventStreamPosition()
        client.clear()
      }
    }
  } finally {
    globalThis.fetch = originalFetch
    dom.window.document.removeEventListener('click', preventNavigation)
    dom.window.close()
    if (oldReact) Object.defineProperty(globalThis, 'React', oldReact)
    else Reflect.deleteProperty(globalThis, 'React')
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
