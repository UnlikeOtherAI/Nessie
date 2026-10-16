import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import type { AuthSessionContextValue } from '../src/providers/auth-session-context.js'

// Actual domain observers and stream consumer. Local rendered gate only.
test('covered reads retain privacy checks and completion recovers independently of a pending target', async (t) => {
  const dom = new JSDOM('<!doctype html><section id="layer" data-phone-navigation-route="fixture"><div id="root"></div></section>',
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
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
  const { ApiClientProvider, createApiClient } = await import('@nessie/client-core')
  const { BoardTicketWorkRecordSchema } = await import('@nessie/schemas')
  const { AuthSessionContext } = await import('../src/providers/auth-session-context.js')
  const { OverlayLayerProvider } = await import('../src/navigation/overlay-layer.js')
  const { useLayerRefresh } = await import('../src/providers/LayerReadActivityProvider.js')
  const { useThreadMessages, useThreadMessage, useThreadReplies, useThreadStream } =
    await import('../src/facades/threads/hooks.js')
  const { useUnreadDirectMessageSummary } = await import('../src/facades/threads/unread-direct-messages.js')
  const { useThreadBrowserSessions } = await import('../src/facades/browser-cloud/hooks.js')
  const { useBoardTicketWork } = await import('../src/facades/ticket-work/hooks.js')
  const { refreshThreadMessage, runThreadMessageMutation } = await import('../src/facades/threads/message-updates.js')
  const { threadKeys } = await import('../src/facades/threads/keys.js')
  const { flattenThreadMessagePages } = await import('../src/facades/threads/queries.js')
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
  const paths: string[] = []
  const board = BoardTicketWorkRecordSchema.parse({ pickups: [], viewerCanCreateTriggers: false,
    cards: [{ taskId: uid(21), agentId: uid(22), agentName: 'Fixture agent', status: 'active', stateReason: null }] })
  let history = pages(1)
  history.pages[0]!.data = [message(1, { role: 'assistant' }), message(2)]
  let current = history.pages[0]!.data[0]!
  const detailRoot = message(90)
  const detailReplies = pages(1, detailRoot.id)
  detailReplies.pages[0]!.data = [message(91, { rootMessageId: detailRoot.id })]
  client.setQueryData(threadKeys.messages(threadId), structuredClone(history))
  let heldTarget: Promise<Response> | undefined
  let releaseTarget: ((value: Response) => void) | undefined
  let heldRoot: Promise<Response> | undefined
  let heldReplies: Promise<Response> | undefined
  let releaseRoot: ((value: Response) => void) | undefined
  let releaseReplies: ((value: Response) => void) | undefined
  let holdNextHistory = false
  let releaseHistory: (() => void) | undefined
  const historyAttempts: { completed: boolean }[] = []
  let finishMutation: (() => void) | undefined
  let pendingTarget: Promise<void> | undefined
  let targetCurrent = true
  let stream: ReadableStreamDefaultController<Uint8Array> | undefined
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (request, options) => {
    const url = new URL(request instanceof Request ? request.url : String(request), dom.window.location.origin)
    paths.push(url.pathname + url.search)
    if (url.pathname.endsWith('/stream')) return new Response(new ReadableStream<Uint8Array>({ start(controller) {
      stream = controller
      options?.signal?.addEventListener('abort', () => {
        try { controller.error(new DOMException('aborted', 'AbortError')) } catch { /* already closed */ }
      }, { once: true })
    } }), { status: 200, headers: { 'content-type': 'text/event-stream' } })
    if (url.pathname.endsWith(`/messages/${detailRoot.id}`)) {
      return heldRoot ?? Response.json({ data: { message: detailRoot } })
    }
    if (url.pathname.endsWith(`/messages/${current.id}`)) return heldTarget ?? Response.json({ data: { message: current } })
    if (url.pathname.endsWith('/messages')) {
      const index = url.searchParams.has('before') ? 1 : 0
      if (url.searchParams.has('rootMessageId')) return heldReplies ?? Response.json(detailReplies.pages[index])
      const attempt = { completed: false }
      historyAttempts.push(attempt)
      const response = Response.json(history.pages[index])
      if (holdNextHistory && index === 0) {
        holdNextHistory = false
        await new Promise<void>((resolve) => { releaseHistory = resolve })
      }
      attempt.completed = true
      return response
    }
    if (url.pathname.endsWith('/thinking')) return Response.json({ data: { runs: [] } })
    if (url.pathname.endsWith('/document-streams')) return Response.json({ data: { sessions: [] } })
    if (url.pathname.endsWith('/browser-sessions')) return Response.json({ data: { sessions: [] } })
    if (url.pathname.endsWith('/ticket-work')) return Response.json({ data: board })
    if (url.pathname === '/api/direct-messages/unread/summary') return Response.json({ data: { unreadTotal: 0 } })
    throw new Error(`Unexpected domain fixture request ${url.pathname}`)
  }
  const flush = async () => act(async () => {
    for (let i = 0; i < 20; i += 1) { await Promise.resolve(); t.mock.timers.tick(0) }
  })
  const count = (suffix: string) => paths.filter((path) => path.split('?')[0]!.endsWith(suffix)).length
  let refresh: (() => Promise<unknown>) | undefined
  const Page = ({ streaming, details }: { streaming: boolean; details: boolean }) => {
    const messages = useThreadMessages(threadId, { refetchInterval: 5_000 })
    const rootDetail = useThreadMessage(details ? threadId : undefined, details ? detailRoot.id : undefined)
    const replies = useThreadReplies(details ? threadId : undefined, details ? detailRoot.id : undefined)
    useThreadBrowserSessions(threadId, { refetchInterval: 5_000 })
    useBoardTicketWork(uid(30), uid(31))
    useThreadStream(streaming ? threadId : undefined)
    refresh = useLayerRefresh()
    return h('div', null, h('input', { defaultValue: 'draft' }),
      h('div', { 'data-messages': true }, messages.data.map((row) => h('p', { key: row.id },
        row.restricted ? 'withheld' : row.content))),
      h('div', { 'data-root-body': true }, rootDetail.data?.message.content),
      h('div', { 'data-reply-bodies': true }, replies.data.map((row) => h('p', { key: row.id }, row.content))))
  }
  const Global = () => { useUnreadDirectMessageSummary(); return null }
  const render = (streaming = false, details = false) => root.render(h(AuthSessionContext.Provider, { value: session },
    h(ApiClientProvider, { client: api }, h(QueryClientProvider, { client }, h(Global),
      h(OverlayLayerProvider, { element: () => layer }, h(Page, { streaming, details }))))))
  try {
    activateTeamContent({ apiOrigin: dom.window.location.origin, userId: me.user.id,
      organizationId: me.context.organizationId, teamId: me.context.teamId })
    await act(async () => render())
    await flush()
    const input = layer.querySelector('input')!
    const scroller = layer.querySelector<HTMLElement>('[data-messages]')!
    input.value = 'retained draft'
    scroller.scrollTop = 117
    await act(async () => layer.setAttribute('inert', ''))
    await flush()
    const before = { history: count('/messages'), browser: count('/browser-sessions'),
      board: count('/ticket-work'), badge: count('/unread/summary') }
    await act(async () => { t.mock.timers.tick(20_001) })
    await flush()
    assert.equal(count('/messages'), before.history)
    assert.equal(count('/browser-sessions'), before.browser)
    assert.equal(count('/ticket-work'), before.board)
    assert.ok(count('/unread/summary') > before.badge, 'global unread reconciliation remains enabled')
    current = { ...current, restricted: true, content: '', metadata: undefined }
    history.pages[0]!.data[0] = current
    await act(async () => { await refreshThreadMessage(client, api, threadId, current.id) })
    await flush()
    assert.equal(count(`/messages/${current.id}`), 1, 'covered correctness work remains a bounded current-record GET')
    assert.equal(count('/messages'), before.history, 'the targeted read does not refetch covered history')
    assert.equal(scroller.textContent?.includes('Private message 1'), false, 'revoked body retires before reveal')
    await act(async () => layer.removeAttribute('inert'))
    await flush()
    assert.equal(count('/messages'), before.history + 1)
    assert.equal(count('/browser-sessions'), before.browser + 1)
    assert.equal(count('/ticket-work'), before.board + 1)
    assert.equal(layer.querySelector('input'), input)
    assert.equal(input.value, 'retained draft')
    assert.equal(scroller.scrollTop, 117)
    const badgeBeforePull = count('/unread/summary')
    await act(async () => { await refresh!() })
    await flush()
    assert.equal(count('/unread/summary'), badgeBeforePull + 1,
      'explicit pull preserves all active reads until mixed facade adoption is complete')

    // An earlier lifecycle target is waiting for a mutation. Completion starts
    // required full coverage; resuming that target must not cancel the only
    // recovery and then starve it on a never-settling one-record GET.
    history = pages(2)
    history.pages[1]!.data[0] = message(1, { role: 'assistant' })
    current = { ...history.pages[1]!.data[0]!, content: 'Current watch result' }
    await act(async () => {
      client.setQueryData(threadKeys.messages(threadId), structuredClone(history)); render(true)
    })
    await flush()
    assert.ok(stream)
    heldTarget = new Promise<Response>((resolve) => { releaseTarget = resolve })
    const mutation = runThreadMessageMutation(client, threadId, current.id,
      () => new Promise<void>((resolve) => { finishMutation = resolve }))
    pendingTarget = refreshThreadMessage(client, api, threadId, current.id, () => targetCurrent)
    await flush()
    const fullBefore = count('/messages')
    const completedBefore = historyAttempts.filter((attempt) => attempt.completed).length
    const targetBefore = count(`/messages/${current.id}`)
    holdNextHistory = true
    await act(async () => stream!.enqueue(new TextEncoder().encode(`event: stream.done\ndata: ${JSON.stringify({
      runId: uid(40), messageId: current.id, content: 'Unverified completion', createdAt: current.createdAt,
    })}\n\n`)))
    await flush()
    assert.equal(count(`/messages/${current.id}`), targetBefore, 'completion itself adds no target GET')
    assert.equal(count('/messages'), fullBefore + 1, 'completion starts scoped full recovery without waiting for mutation')
    assert.ok(scroller.textContent?.includes('Private message 1'),
      'ordinary visible completion retains the valid feed while its full HTTP response is held')
    assert.equal(layer.querySelector('input'), input)
    assert.equal(input.value, 'retained draft')
    assert.equal(scroller.scrollTop, 117, 'ordinary completion must not flash or reset the retained viewport')
    assert.deepEqual(client.getQueryData<typeof history>(threadKeys.messages(threadId))?.pages.map((page) =>
      page.data.map((row) => row.id)), history.pages.map((page) => page.data.map((row) => row.id)))
    history.pages[1]!.data[0] = current
    history.pages[0]!.data[0] = { ...history.pages[0]!.data[0]!, metadata: { silentWriter: true } }
    await act(async () => { finishMutation!(); await mutation })
    await flush()
    assert.equal(count(`/messages/${current.id}`), targetBefore + 1, 'earlier lifecycle target is now held on HTTP')
    assert.equal(count('/messages'), fullBefore + 3, 'cancelled full recovery restarts both pages independently of held target')
    assert.equal(historyAttempts.filter((attempt) => attempt.completed).length, completedBefore + 2)
    const final = client.getQueryData<typeof history>(threadKeys.messages(threadId))!
    assert.deepEqual(final.pages.map((page) => page.data.map((row) => row.id)),
      history.pages.map((page) => page.data.map((row) => row.id)))
    assert.equal(flattenThreadMessagePages(final).find((row) => row.id === current.id)?.content, 'Current watch result')
    assert.equal(final.pages[0]!.data[0]!.metadata?.silentWriter, true, 'unsupported-writer completion safety remains')
    await act(async () => releaseHistory!())
    await flush()
    assert.equal(client.getQueryData<typeof history>(threadKeys.messages(threadId))?.pages[0]!.data[0]!
      .metadata?.silentWriter, true, 'late cancelled history cannot replace completed recovery')

    targetCurrent = false
    releaseTarget!(Response.json({ data: { message: current } }))
    await pendingTarget
    heldTarget = undefined
    history = pages(1)
    history.pages[0]!.data = [message(1)]
    const siblingRootKey = threadKeys.message(uid(777), detailRoot.id)
    client.setQueryData(siblingRootKey, { message: message(93, { threadId: uid(777) }) })
    await act(async () => {
      client.setQueryData(threadKeys.messages(threadId), structuredClone(history)); render(true, true)
    })
    await flush()
    assert.ok(scroller.textContent?.includes('Private message 1'))
    assert.ok(layer.querySelector('[data-root-body]')?.textContent?.includes('Private message 90'))
    assert.ok(layer.querySelector('[data-reply-bodies]')?.textContent?.includes('Private message 91'))
    await act(async () => layer.setAttribute('inert', ''))
    await flush()
    const beforeGap = count('/messages')
    await act(async () => stream!.enqueue(new TextEncoder().encode(
      'event: realtime.gap\ndata: {"reason":"replay_unavailable"}\n\n')))
    await flush()
    assert.equal(count('/messages'), beforeGap, 'covered observers do not start avoidable full reads')
    history.pages[0]!.data[0] = message(1, { restricted: true, content: '' })
    holdNextHistory = true
    heldRoot = new Promise<Response>((resolve) => { releaseRoot = resolve })
    heldReplies = new Promise<Response>((resolve) => { releaseReplies = resolve })
    await act(async () => layer.removeAttribute('inert'))
    await flush()
    assert.equal(count('/messages'), beforeGap + 2, 'reveal starts one current history and one reply read')
    assert.equal(scroller.textContent?.includes('Private message 1'), false,
      'a gap-invalidated readable body must not revive while the reveal response is held')
    assert.equal(layer.querySelector('[data-root-body]')?.textContent?.includes('Private message 90'), false)
    assert.equal(layer.querySelector('[data-reply-bodies]')?.textContent?.includes('Private message 91'), false)
    assert.equal(input.value, 'retained draft')
    assert.equal(scroller.scrollTop, 117)
    await act(async () => releaseHistory!())
    await flush()
    assert.equal(scroller.textContent?.includes('Private message 1'), false)
    assert.ok(scroller.textContent?.includes('withheld'))
    assert.equal(layer.querySelector('[data-root-body]')?.textContent?.includes('Private message 90'), false,
      'main history success cannot clear a separately held root detail obligation')
    await act(async () => {
      releaseRoot!(Response.json({ error: { code: 'THREAD_NOT_FOUND', message: 'Thread not found' } }, { status: 403 }))
      releaseReplies!(Response.json({ error: { code: 'THREAD_NOT_FOUND', message: 'Thread not found' } }, { status: 404 }))
    })
    await flush()
    assert.equal(layer.querySelector('[data-root-body]')?.textContent?.includes('Private message 90'), false)
    assert.equal(layer.querySelector('[data-reply-bodies]')?.textContent?.includes('Private message 91'), false)
    assert.equal(client.getQueryState(siblingRootKey)?.isInvalidated, false, 'another thread root identity remains separate')
    assert.equal(client.getQueryData<{ message: { content: string } }>(siblingRootKey)?.message.content, 'Private message 93')
  } finally {
    targetCurrent = false
    finishMutation?.()
    releaseHistory?.()
    releaseRoot?.(Response.json({ data: { message: detailRoot } }))
    releaseReplies?.(Response.json(detailReplies.pages[0]))
    releaseTarget?.(Response.json({ data: { message: current } }))
    await pendingTarget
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
