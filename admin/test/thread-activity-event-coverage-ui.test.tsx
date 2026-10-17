import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import type { AuthSessionContextValue } from '../src/providers/auth-session-context.js'

test('healthy global lifecycle resets cover rich pages without broadening a local thread gap', async (t) => {
  const dom = new JSDOM('<!doctype html><div id="root"></div><section id="layer"></section>',
    { url: 'https://app.example', pretendToBeVisual: true })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, navigator: dom.window.navigator, MutationObserver: dom.window.MutationObserver,
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const React = await import('react')
  const { act, createElement: h } = React
  const oldReact = Object.getOwnPropertyDescriptor(globalThis, 'React')
  Object.defineProperty(globalThis, 'React', { configurable: true, writable: true, value: React })
  const { createRoot } = await import('react-dom/client')
  const { createPortal } = await import('react-dom')
  const { MemoryRouter } = await import('react-router-dom')
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
  const { ApiClientProvider, createApiClient } = await import('@nessie/client-core')
  const { ThreadActivityRecordSchema } = await import('@nessie/schemas')
  const { AuthSessionContext } = await import('../src/providers/auth-session-context.js')
  const { OverlayLayerProvider } = await import('../src/navigation/overlay-layer.js')
  const { useThreadActivityPage, useThreadActivitySummary, useThreadActivityEvents } =
    await import('../src/facades/threads/activity-hooks.js')
  const { useThreadMessages, useThreadStream } = await import('../src/facades/threads/hooks.js')
  const { useRealtimeGapRecovery } = await import('../src/facades/realtime/realtime-gap.js')
  const { useEventStream } = await import('../src/facades/realtime/event-stream.js')
  const { threadKeys } = await import('../src/facades/threads/keys.js')
  const { message, uid, threadId } = await import('./thread-message-update-fixture.js')
  const { activateTeamContent, retireTeamContent } = await import('../src/lib/team-content-context.js')
  const { makeMe } = await import('../e2e/live-entitlements/data.js')
  const me = makeMe('member')
  const unused = async (): Promise<never> => { throw new Error('Unexpected fixture auth operation') }
  const session: AuthSessionContextValue = {
    addAccount: unused, admission: { admitted: () => undefined, refused: unused }, applyMeResponse: unused,
    bootstrap: unused, bootstrapState: null, devLogin: unused, redeemLoginCode: unused,
    listSignedInAccounts: unused, login: unused, logout: unused, me,
    readCurrentToken: () => 'fixture-token', reconcileSession: unused, recoveryExchange: unused,
    refreshAccessToken: unused, refreshSession: unused, setUoaLocale: unused, sessionMode: 'renewable',
    sessionState: 'authenticated', signedOutReason: null, switchAccount: unused,
    switchContext: unused, switchUoaTeam: unused, token: 'fixture-token',
  }
  const client = new QueryClient({ defaultOptions: { queries: {
    retry: false, gcTime: Infinity, staleTime: Infinity,
  } } })
  const api = createApiClient({ baseUrl: dom.window.location.origin, token: session.token })
  const layer = dom.window.document.getElementById('layer')!
  const root = createRoot(dom.window.document.getElementById('root')!)
  const activity = (value: number) => {
    const root = message(value)
    const reply = message(value + 1, { rootMessageId: root.id })
    return ThreadActivityRecordSchema.parse({ rootMessageId: root.id, threadId, channelId: uid(700),
      threadTitle: null, threadAgentId: null, channelLabel: 'Private room', root,
      recentReplies: [reply], latestReply: reply, replyCount: 1, unread: true })
  }
  let items = [activity(10)]
  const activityResponse = () => Response.json({ data: { items, unreadTotal: items.length, hasMore: false },
    meta: { hasMore: false, nextCursor: null, prevCursor: null } })
  let held: Promise<Response> | undefined
  let release: ((response: Response) => void) | undefined
  const streams = new Map<string, ReadableStreamDefaultController<Uint8Array>>()
  const globalFrames: string[] = []
  const attempts: { path: string; returned: boolean }[] = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (request, options) => {
    const url = new URL(request instanceof Request ? request.url : String(request), dom.window.location.origin)
    const attempt = { path: url.pathname, returned: false }
    attempts.push(attempt)
    let response: Response
    if (url.pathname.endsWith('/stream')) response = new Response(new ReadableStream<Uint8Array>({ start(controller) {
      streams.set(url.pathname, controller)
      options?.signal?.addEventListener('abort', () => {
        try { controller.error(new DOMException('aborted', 'AbortError')) } catch { /* already closed */ }
      }, { once: true })
    } }), { headers: { 'content-type': 'text/event-stream' } })
    else if (url.pathname === '/api/threads/activity') response = await (held ?? activityResponse())
    else if (url.pathname === '/api/threads/activity/summary') response = Response.json({ data: { unreadTotal: items.length } })
    else if (url.pathname === `/api/threads/${threadId}/messages`) response = Response.json({ data: [message(60)],
      meta: { hasMore: false, nextCursor: null, prevCursor: null } })
    else if (url.pathname.endsWith('/thinking')) response = Response.json({ data: { runs: [] } })
    else if (url.pathname.endsWith('/document-streams')) response = Response.json({ data: { sessions: [] } })
    else throw new Error('Unexpected controlled request: ' + url.pathname)
    attempt.returned = true
    return response
  }
  const count = (suffix: string) => attempts.filter((attempt) => attempt.path.endsWith(suffix)).length
  const flush = async () => act(async () => {
    for (let index = 0; index < 25; index += 1) { await Promise.resolve(); t.mock.timers.tick(0) }
  })
  const publish = async (path: string, event: string, data: unknown = {}) => {
    const stream = streams.get(path)
    assert.ok(stream)
    await act(async () => stream.enqueue(new TextEncoder().encode(
      `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)))
    await flush()
  }
  const Page = () => {
    const list = useThreadActivityPage(false)
    return h('div', null, list.items.map((item) => h('p', { key: item.rootMessageId },
      item.root.content, ...item.recentReplies.map((reply) => reply.content))))
  }
  const Global = () => {
    useRealtimeGapRecovery(); useThreadActivityEvents(); useThreadActivitySummary()
    useEventStream({ enabled: true, onFrame: (frame) => { globalFrames.push(frame.event ?? '') } })
    return null
  }
  const Thread = () => { useThreadMessages(threadId); useThreadStream(threadId); return null }
  try {
    activateTeamContent({ apiOrigin: dom.window.location.origin, userId: me.user.id,
      organizationId: me.context.organizationId, teamId: me.context.teamId })
    await act(async () => root.render(h(AuthSessionContext.Provider, { value: session },
      h(ApiClientProvider, { client: api }, h(QueryClientProvider, { client }, h(Global), h(Thread),
        createPortal(h(MemoryRouter, null, h(OverlayLayerProvider, { element: () => layer }, h(Page))), layer))))))
    await flush()
    assert.equal(streams.size, 2, 'one global and one thread stream are actually attached')
    assert.ok(layer.textContent!.includes('Private message 10'))
    const before = { activity: count('/activity'), history: count('/messages'), thinking: count('/thinking'),
      documents: count('/document-streams'), summary: count('/summary') }
    await publish(`/api/threads/${threadId}/stream`, 'realtime.gap', { reason: 'replay_cursor_unavailable' })
    assert.equal(count('/messages'), before.history + 1)
    assert.equal(count('/thinking'), before.thinking + 1)
    assert.equal(count('/document-streams'), before.documents + 1)
    assert.equal(count('/activity'), before.activity, 'a local gap adds no unproven broad inbox read')
    assert.equal(count('/summary'), before.summary)
    await publish('/api/events/stream', 'alert.read', { type: 'event', event: 'alert.read',
      ts: new Date(0).toISOString(), data: { userId: me.user.id, alertIds: [] } })
    assert.deepEqual(globalFrames, ['alert.read'], 'the independently healthy global stream still dispatches frames')
    assert.equal(count('/activity'), before.activity)
    t.diagnostic(JSON.stringify({ phase: 'healthy-global-local-gap', attempts }))
    for (const [index, event] of ['message.disclosure.changed', 'message.deleted'].entries()) {
      if (index) {
        items = [activity(20)]
        await act(async () => { await client.invalidateQueries({ queryKey: threadKeys.activity(false) }) })
        await flush()
      }
      const oldBody = items[0]!.root.content
      assert.ok(layer.textContent!.includes(oldBody))
      await act(async () => layer.setAttribute('inert', ''))
      await flush()
      held = new Promise<Response>((resolve) => { release = resolve })
      const reads = { activity: count('/activity'), summary: count('/summary') }
      await publish('/api/events/stream', event, { type: 'event', event, ts: new Date(0).toISOString(),
        data: { threadId, messageId: items[0]!.rootMessageId } })
      assert.equal(layer.textContent!.includes(oldBody), false, 'the existing event reset retires old inline bodies')
      assert.equal(count('/activity'), reads.activity, 'a covered event reset performs no inbox GET')
      assert.equal(count('/summary'), reads.summary + 1, 'the compact global summary still refreshes')
      await act(async () => layer.removeAttribute('inert'))
      await flush()
      assert.equal(count('/activity'), reads.activity + 1, 'one owning read starts on reveal')
      assert.equal(layer.textContent!.includes(oldBody), false, 'the reset cannot revive bodies while reveal is held')
      items = []
      await act(async () => { held = undefined; release!(activityResponse()); release = undefined })
      await flush()
      assert.equal(layer.textContent!.includes(oldBody), false)
      assert.equal(layer.textContent, '', 'fresh empty result leaves no old body projection')
      const page = client.getQueryCache().findAll({ queryKey: threadKeys.activity(false) })[0]!
      assert.equal(page.state.status, 'success')
      assert.deepEqual(client.getQueryData<{ data: { items: unknown[] } }>(page.queryKey)?.data.items, [])
      t.diagnostic(JSON.stringify({ phase: event + '-covered-reset', attempts }))
    }
    assert.equal(globalFrames.includes('realtime.gap'), false, 'no global gap manufactured these event resets')
  } finally {
    release?.(Response.json({ data: { items: [], hasMore: false, unreadTotal: 0 } }))
    await act(async () => root.unmount())
    retireTeamContent(); client.clear(); globalThis.fetch = originalFetch; t.mock.timers.reset(); dom.window.close()
    if (oldReact) Object.defineProperty(globalThis, 'React', oldReact)
    else Reflect.deleteProperty(globalThis, 'React')
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
