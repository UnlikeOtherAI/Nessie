import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import type { AuthSessionContextValue } from '../src/providers/auth-session-context.js'

// The owning rich-page facade, not the old per-card message/replies readers.
test('a global-only gap fences each rich activity page independently across covered reveal', async (t) => {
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
  const { useThreadActivityPage, useThreadActivitySummary } = await import('../src/facades/threads/activity-hooks.js')
  const { useRealtimeGapRecovery } = await import('../src/facades/realtime/realtime-gap.js')
  const { isThreadReadPresentationWithheld } = await import('../src/facades/threads/message-read-reconciliation.js')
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
  const item = (value: number) => {
    const root = message(value)
    const reply = message(value + 1, { rootMessageId: root.id })
    return ThreadActivityRecordSchema.parse({ rootMessageId: root.id, threadId, channelId: uid(700),
      threadTitle: null, threadAgentId: null, channelLabel: 'Private room', root,
      recentReplies: [reply], latestReply: reply, replyCount: 1, unread: true })
  }
  const initial = [item(10), item(20)]
  const current = [item(30), item(40)]
  const response = (page: number, fresh = false, empty = false) => Response.json({
    data: { items: empty ? [] : [(fresh ? current : initial)[page]], unreadTotal: 2,
      hasMore: page === 0, ...(page === 0 ? { nextCursor: 'second-page' } : {}) },
    meta: { hasMore: page === 0, nextCursor: page === 0 ? 'second-page' : null, prevCursor: null },
  })
  const releases = new Map<number, (response: Response) => void>()
  const held = new Map<number, Promise<Response>>()
  const fresh = new Set<number>()
  const empty = new Set<number>()
  const attempts: { path: string; page: number | 'summary' | 'stream'; returned: boolean }[] = []
  let stream: ReadableStreamDefaultController<Uint8Array> | undefined
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (request, options) => {
    const url = new URL(request instanceof Request ? request.url : String(request), dom.window.location.origin)
    const path = url.pathname + url.search
    if (url.pathname === '/api/events/stream') {
      attempts.push({ path, page: 'stream', returned: true })
      return new Response(new ReadableStream<Uint8Array>({ start(controller) {
        stream = controller
        options?.signal?.addEventListener('abort', () => {
          try { controller.error(new DOMException('aborted', 'AbortError')) } catch { /* already closed */ }
        }, { once: true })
      } }), { headers: { 'content-type': 'text/event-stream' } })
    }
    assert.ok(['/api/threads/activity', '/api/threads/activity/summary'].includes(url.pathname),
      'No per-card detail, history, thread stream or unexpected HTTP is permitted: ' + path)
    const page = url.pathname.endsWith('/summary') ? 'summary' : url.searchParams.has('cursor') ? 1 : 0
    const attempt = { path, page, returned: false }
    attempts.push(attempt)
    const result = page === 'summary' ? Response.json({ data: { unreadTotal: 2 } })
      : await (held.get(page) ?? response(page, fresh.has(page), empty.has(page)))
    attempt.returned = true
    return result
  }
  const flush = async () => act(async () => {
    for (let index = 0; index < 25; index += 1) { await Promise.resolve(); t.mock.timers.tick(0) }
  })
  const count = (page: number | 'summary' | 'stream') => attempts.filter((attempt) => attempt.page === page).length
  const hold = (page: number) => held.set(page, new Promise<Response>((resolve) => { releases.set(page, resolve) }))
  const release = (page: number, result: Response) => {
    held.delete(page)
    releases.get(page)!(result)
    releases.delete(page)
  }
  let list: ReturnType<typeof useThreadActivityPage>
  const Page = () => {
    list = useThreadActivityPage(false)
    return h('div', null, h('input', { defaultValue: 'draft' }),
      h('div', { 'data-cards': true }, list.items.map((activity) => h('article', { key: activity.rootMessageId },
        h('p', null, activity.root.content), ...activity.recentReplies.map((reply) => h('p',
          { key: reply.id }, reply.content))))), h('span', { 'data-page': true }, list.page))
  }
  const Global = () => { useRealtimeGapRecovery(); useThreadActivitySummary(); return null }
  const bodies = () => ({ root: layer.textContent!.includes('Private message 10'),
    reply: layer.textContent!.includes('Private message 11') })
  try {
    activateTeamContent({ apiOrigin: dom.window.location.origin, userId: me.user.id,
      organizationId: me.context.organizationId, teamId: me.context.teamId })
    await act(async () => root.render(h(AuthSessionContext.Provider, { value: session },
      h(ApiClientProvider, { client: api }, h(QueryClientProvider, { client }, h(Global),
        createPortal(h(MemoryRouter, null, h(OverlayLayerProvider, { element: () => layer }, h(Page))), layer))))))
    await flush()
    assert.equal(count('stream'), 1)
    assert.deepEqual(bodies(), { root: true, reply: true })
    const first = client.getQueryCache().findAll({ queryKey: threadKeys.activity(false) })[0]!
    await act(async () => list.onPageChange(1))
    await flush()
    assert.equal(list!.page, 1)
    assert.ok(layer.textContent!.includes('Private message 20'))
    const second = client.getQueryCache().findAll({ queryKey: threadKeys.activity(false) })
      .find((query) => query !== first)!
    await act(async () => list.onPageChange(0))
    await flush()
    assert.deepEqual(bodies(), { root: true, reply: true })
    const input = layer.querySelector('input')!
    const scroller = layer.querySelector<HTMLElement>('[data-cards]')!
    input.value = 'retained inbox draft'
    scroller.scrollTop = 83
    await act(async () => layer.setAttribute('inert', ''))
    await flush()
    const before = { first: count(0), second: count(1), summary: count('summary') }
    hold(0)
    hold(1)
    await act(async () => stream!.enqueue(new TextEncoder().encode(
      'event: realtime.gap\ndata: {"reason":"replay_scope_missing"}\n\n')))
    await flush()
    assert.equal(count(0), before.first)
    assert.equal(count(1), before.second)
    assert.equal(count('summary'), before.summary + 1, 'body-free global summary still refreshes')
    await act(async () => layer.removeAttribute('inert'))
    await flush()
    assert.equal(count(0), before.first + 1)
    assert.equal(count(1), before.second, 'the dormant other page does not fetch')
    t.diagnostic(JSON.stringify({ phase: 'global-only-activity-reveal-held', bodies: bodies(),
      draft: input.value, scrollTop: scroller.scrollTop, attempts }))
    assert.deepEqual(bodies(), { root: false, reply: false },
      'rich owning-page root/reply bodies must not reappear while the global-gap proof is held')
    await act(async () => release(0, Response.json({ error: { message: 'Resource refused' } }, { status: 403 })))
    await flush()
    assert.equal(list!.query.isError, true)
    assert.deepEqual(bodies(), { root: false, reply: false }, 'a refused activity page never revives cached previews')
    fresh.add(0)
    await act(async () => { await client.invalidateQueries({ queryKey: first.queryKey, exact: true }) })
    await flush()
    assert.ok(layer.textContent!.includes('Private message 30'), 'current-page success restores only current content')
    assert.equal(isThreadReadPresentationWithheld(client, first.queryKey), false)
    assert.equal(isThreadReadPresentationWithheld(client, second.queryKey), true,
      'a dormant other page remains fenced without withholding this successful page')
    await act(async () => list.onPageChange(1))
    await flush()
    assert.equal(layer.textContent!.includes('Private message 20'), false, 'dormant-page old bodies stay withheld')
    assert.equal(count(1), before.second + 1)
    await act(async () => release(1, Response.json({ error: { message: 'Resource missing' } }, { status: 404 })))
    await flush()
    assert.equal(layer.textContent!.includes('Private message 20'), false)
    assert.equal(isThreadReadPresentationWithheld(client, second.queryKey), true)
    empty.add(1)
    await act(async () => { await client.invalidateQueries({ queryKey: second.queryKey, exact: true }) })
    await flush()
    assert.equal(isThreadReadPresentationWithheld(client, second.queryKey), false, 'fresh empty result releases its page')
    assert.equal(list!.items.length, 0)
    assert.equal(layer.querySelector('input'), input)
    assert.equal(input.value, 'retained inbox draft')
    assert.equal(scroller.scrollTop, 83)
    t.diagnostic(JSON.stringify({ phase: 'global-only-activity-complete', attempts }))
  } finally {
    for (const page of [...held.keys()]) release(page, Response.json({ error: { message: 'Fixture cleanup' } },
      { status: 403 }))
    await act(async () => root.unmount())
    retireTeamContent()
    client.clear()
    globalThis.fetch = originalFetch
    t.mock.timers.reset()
    dom.window.close()
    if (oldReact) Object.defineProperty(globalThis, 'React', oldReact)
    else Reflect.deleteProperty(globalThis, 'React')
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
