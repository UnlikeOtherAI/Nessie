import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import type { AuthSessionContextValue } from '../src/providers/auth-session-context.js'

// Controlled HTTP + the actual global SSE owner; no thread stream is mounted.
test('a global-only gap withholds covered message bodies until each entitled read succeeds', async (t) => {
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
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
  const { ApiClientProvider, createApiClient } = await import('@nessie/client-core')
  const { AuthSessionContext } = await import('../src/providers/auth-session-context.js')
  const { OverlayLayerProvider } = await import('../src/navigation/overlay-layer.js')
  const { useLayerRefresh } = await import('../src/providers/LayerReadActivityProvider.js')
  const { useThreadMessages, useThreadMessage, useThreadReplies } = await import('../src/facades/threads/hooks.js')
  const { useUnreadDirectMessageSummary } = await import('../src/facades/threads/unread-direct-messages.js')
  const { useRealtimeGapRecovery } = await import('../src/facades/realtime/realtime-gap.js')
  const { isThreadReadPresentationWithheld } = await import('../src/facades/threads/message-read-reconciliation.js')
  const { threadKeys } = await import('../src/facades/threads/keys.js')
  const { message, pages, uid, threadId } = await import('./thread-message-update-fixture.js')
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
  const detailRoot = message(90)
  const siblingThreadId = uid(777)
  const siblingRoot = message(93, { threadId: siblingThreadId })
  const siblingKey = threadKeys.message(siblingThreadId, siblingRoot.id)
  const keys = { history: threadKeys.messages(threadId), root: threadKeys.message(threadId, detailRoot.id),
    replies: threadKeys.repliesOf(threadId, detailRoot.id) }
  type Read = keyof typeof keys
  const releases = new Map<Read, (response: Response) => void>()
  const held = new Map<Read, Promise<Response>>()
  const attempts: { path: string; kind: Read | 'global' | 'sibling' | 'stream'; returned: boolean }[] = []
  let history = pages(1)
  history.pages[0]!.data = [message(1)]
  let replies = pages(1, detailRoot.id)
  replies.pages[0]!.data = [message(91, { rootMessageId: detailRoot.id })]
  let rootBody = detailRoot
  let stream: ReadableStreamDefaultController<Uint8Array> | undefined
  const originalFetch = globalThis.fetch
  const responseFor = async (kind: Read): Promise<Response> => {
    if (held.has(kind)) return held.get(kind)!
    return Response.json(kind === 'history' ? history.pages[0] : kind === 'replies' ? replies.pages[0]
      : { data: { message: rootBody } })
  }
  globalThis.fetch = async (request, options) => {
    const url = new URL(request instanceof Request ? request.url : String(request), dom.window.location.origin)
    const path = url.pathname + url.search
    if (url.pathname === '/api/events/stream') {
      attempts.push({ path, kind: 'stream', returned: true })
      return new Response(new ReadableStream<Uint8Array>({ start(controller) {
        stream = controller
        options?.signal?.addEventListener('abort', () => {
          try { controller.error(new DOMException('aborted', 'AbortError')) } catch { /* already closed */ }
        }, { once: true })
      } }), { status: 200, headers: { 'content-type': 'text/event-stream' } })
    }
    const kind = url.pathname.endsWith('/unread/summary') ? 'global'
      : url.pathname.includes(siblingThreadId) ? 'sibling'
        : url.pathname.endsWith('/messages') ? url.searchParams.has('rootMessageId') ? 'replies' : 'history'
          : url.pathname.endsWith('/messages/' + detailRoot.id) ? 'root' : undefined
    assert.ok(kind, 'Unexpected fixture HTTP request: ' + path + '; no thread stream is permitted')
    const attempt = { path, kind, returned: false }
    attempts.push(attempt)
    const response = kind === 'global' ? Response.json({ data: { unreadTotal: 0 } })
      : kind === 'sibling' ? Response.json({ data: { message: siblingRoot } }) : await responseFor(kind)
    attempt.returned = true
    return response
  }
  const flush = async () => act(async () => {
    for (let index = 0; index < 25; index += 1) { await Promise.resolve(); t.mock.timers.tick(0) }
  })
  const count = (kind: typeof attempts[number]['kind']) => attempts.filter((attempt) => attempt.kind === kind).length
  const hold = (kind: Read) => held.set(kind, new Promise<Response>((resolve) => { releases.set(kind, resolve) }))
  const release = (kind: Read, response: Response) => {
    held.delete(kind)
    releases.get(kind)!(response)
    releases.delete(kind)
  }
  let refresh: (() => Promise<unknown>) | undefined
  const Page = () => {
    const messages = useThreadMessages(threadId)
    const detail = useThreadMessage(threadId, detailRoot.id)
    const replyRows = useThreadReplies(threadId, detailRoot.id)
    refresh = useLayerRefresh()
    return h('div', null, h('input', { defaultValue: 'draft' }),
      h('div', { 'data-history': true }, messages.data.map((row) => h('p', { key: row.id },
        row.restricted ? 'withheld' : row.content))),
      h('div', { 'data-root-body': true }, detail.data?.message.content),
      h('div', { 'data-reply-bodies': true }, replyRows.data.map((row) => h('p', { key: row.id }, row.content))))
  }
  const Global = () => {
    useRealtimeGapRecovery()
    useUnreadDirectMessageSummary()
    const sibling = useThreadMessage(siblingThreadId, siblingRoot.id)
    return h('div', { 'data-sibling': true }, sibling.data?.message.content)
  }
  const bodies = () => ({
    history: layer.querySelector('[data-history]')?.textContent?.includes('Private message 1'),
    root: layer.querySelector('[data-root-body]')?.textContent?.includes('Private message 90'),
    replies: layer.querySelector('[data-reply-bodies]')?.textContent?.includes('Private message 91'),
  })
  try {
    activateTeamContent({ apiOrigin: dom.window.location.origin, userId: me.user.id,
      organizationId: me.context.organizationId, teamId: me.context.teamId })
    await act(async () => root.render(h(AuthSessionContext.Provider, { value: session },
      h(ApiClientProvider, { client: api }, h(QueryClientProvider, { client }, h(Global),
        createPortal(h(OverlayLayerProvider, { element: () => layer }, h(Page)), layer))))))
    await flush()
    assert.ok(stream)
    assert.equal(count('stream'), 1, 'only the canonical global SSE connection is open')
    assert.deepEqual(bodies(), { history: true, root: true, replies: true })
    const input = layer.querySelector('input')!
    const scroller = layer.querySelector<HTMLElement>('[data-history]')!
    input.value = 'retained global-gap draft'
    scroller.scrollTop = 117
    await act(async () => layer.setAttribute('inert', ''))
    await flush()
    const before = { history: count('history'), root: count('root'), replies: count('replies'),
      global: count('global'), sibling: count('sibling') }
    for (const kind of Object.keys(keys) as Read[]) hold(kind)
    history.pages[0]!.data = [message(1, { restricted: true, content: '' })]
    await act(async () => stream!.enqueue(new TextEncoder().encode(
      'event: realtime.gap\ndata: {"reason":"replay_scope_missing"}\n\n')))
    await flush()
    for (const kind of Object.keys(keys) as Read[]) assert.equal(count(kind), before[kind],
      'covered observers remain disabled after the global gap')
    assert.equal(count('global'), before.global + 1, 'legitimate global projections still reconcile')
    assert.equal(count('sibling'), before.sibling + 1)
    await act(async () => layer.removeAttribute('inert'))
    await flush()
    for (const kind of Object.keys(keys) as Read[]) assert.equal(count(kind), before[kind] + 1,
      'reveal starts exactly one owning read')
    const observed = { phase: 'global-only-gap-reveal-held', bodies: bodies(), draft: input.value,
      scrollTop: scroller.scrollTop, attempts: attempts.map((attempt) => ({ ...attempt })) }
    t.diagnostic(JSON.stringify(observed))
    assert.deepEqual(bodies(), { history: false, root: false, replies: false },
      'a global gap must not revive missed-disclosure bodies while reveal proofs are held')
    assert.equal(layer.querySelector('input'), input)
    assert.equal(input.value, 'retained global-gap draft')
    assert.equal(scroller.scrollTop, 117)
    await act(async () => release('history', Response.json(history.pages[0])))
    await flush()
    assert.equal(isThreadReadPresentationWithheld(client, keys.history), false)
    assert.equal(isThreadReadPresentationWithheld(client, keys.root), true)
    assert.equal(isThreadReadPresentationWithheld(client, keys.replies), true)
    assert.equal(scroller.textContent, 'withheld')
    assert.deepEqual(bodies(), { history: false, root: false, replies: false })
    await act(async () => {
      release('root', Response.json({ error: { code: 'THREAD_NOT_FOUND', message: 'Thread not found' } }, { status: 403 }))
      release('replies', Response.json({ error: { code: 'THREAD_NOT_FOUND', message: 'Thread not found' } },
        { status: 404 }))
    })
    await flush()
    assert.equal(client.getQueryState(keys.root)?.status, 'error')
    assert.equal(client.getQueryState(keys.replies)?.status, 'error')
    assert.deepEqual(bodies(), { history: false, root: false, replies: false }, 'refusals cannot revive old bodies')
    assert.equal(client.getQueryData<{ message: { content: string } }>(siblingKey)
      ?.message.content, siblingRoot.content, 'another thread retains its own successful authoritative result')
    assert.equal(isThreadReadPresentationWithheld(client, siblingKey), false)
    rootBody = { ...detailRoot, restricted: true, content: '' }
    await act(async () => { await client.invalidateQueries({ queryKey: keys.root, exact: true }) })
    await flush()
    assert.equal(isThreadReadPresentationWithheld(client, keys.root), false)
    assert.equal(isThreadReadPresentationWithheld(client, keys.replies), true, 'root success is not reply proof')
    replies = pages(1, detailRoot.id)
    replies.pages[0]!.data = []
    await act(async () => { await client.invalidateQueries({ queryKey: keys.replies, exact: true }) })
    await flush()
    assert.equal(isThreadReadPresentationWithheld(client, keys.replies), false, 'a fresh empty reply result is proof')
    assert.deepEqual(bodies(), { history: false, root: false, replies: false })
    const globalBeforePull = count('global')
    await act(async () => { await refresh!() })
    await flush()
    assert.equal(count('global'), globalBeforePull + 1, 'conservative mixed-adoption pull still refreshes active globals')
    assert.equal(input.value, 'retained global-gap draft')
    assert.equal(scroller.scrollTop, 117)
    t.diagnostic(JSON.stringify({ phase: 'global-only-gap-complete', bodies: bodies(), attempts }))
  } finally {
    for (const kind of [...held.keys()]) release(kind, Response.json({ error: { message: 'Fixture cleanup' } },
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
