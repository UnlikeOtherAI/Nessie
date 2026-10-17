import { installBaselineFixture, channels, ids, uid } from '../perf-00/baseline-fixture.mjs'

// Actual product readers/renderers; only HTTP and the existing SSE transport
// boundary are controlled. No server, membership or disclosure proof is claimed.
export const installGlobalGapFixture = async (context) => {
  const base = await installBaselineFixture(context, { threadRows: 10 })
  const threadId = channels[0].defaultThreadId
  const roots = Array.from({ length: 40 }, (_, index) => ({
    id: uid(60_000 + index), threadId, role: 'user', userId: ids.user, agentId: null,
    content: `PERF07 private root ${index + 1}\n\n` + 'Synthetic retained message paragraph. '.repeat(20),
    createdAt: new Date(Date.UTC(2026, 9, 16, 9, index)).toISOString(), rootMessageId: null,
    reactions: [], attachmentCount: 0, replyCount: 30, replyParticipantIds: [ids.user], unreadReplyCount: 30,
  }))
  const replies = (root, index) => Array.from({ length: 30 }, (_, reply) => ({ ...root,
    id: uid(70_000 + index * 100 + reply), rootMessageId: root.id, replyCount: 0, unreadReplyCount: 0,
    content: `PERF07 private reply ${index + 1}/${reply + 1}\n\n` + 'Synthetic retained reply paragraph. '.repeat(15),
  }))
  const items = roots.slice(0, 10).map((root, index) => ({ rootMessageId: root.id, threadId,
    threadTitle: null, threadAgentId: null, channelId: channels[0].id, channelLabel: 'General',
    root, recentReplies: replies(root, index).slice(-3), latestReply: replies(root, index).at(-1),
    replyCount: 30, unread: true }))
  const readPaths = { activity: '/api/threads/activity', history: `/api/threads/${threadId}/messages`,
    root: `/api/threads/${threadId}/messages/${roots[0].id}` }
  const attempts = []
  const waiting = new Set()
  let phase = 'initial'
  const meta = { hasMore: false, nextCursor: null, prevCursor: null }
  const classify = (url) => url.pathname === readPaths.activity ? 'activity'
    : url.pathname === readPaths.root ? 'root'
      : url.pathname === readPaths.history ? url.searchParams.has('rootMessageId') ? 'replies' : 'history' : null
  const fulfill = async (route, kind, receipt) => {
    const status = phase === 'refused' ? kind === 'replies' ? 404 : 403 : 200
    const safeRoot = (root) => ({ ...root, restricted: true, content: '' })
    const currentRoots = phase === 'recovered' ? roots.map(safeRoot) : roots
    const currentItems = phase === 'recovered' ? items.map((item) => ({ ...item,
      root: safeRoot(item.root), recentReplies: [], latestReply: { ...item.latestReply, content: '' } })) : items
    const data = kind === 'activity' ? { items: currentItems, hasMore: false, unreadTotal: currentItems.length }
      : kind === 'root' ? { message: currentRoots[0] }
        : kind === 'replies' ? phase === 'recovered' ? [] : replies(roots[0], 0) : currentRoots
    const payload = status === 200 ? { data, ...(kind === 'root' ? {} : { meta }) }
      : { error: { code: status === 404 ? 'NOT_FOUND' : 'FORBIDDEN', message: 'Controlled current read refused' } }
    const body = JSON.stringify(payload)
    await route.fulfill({ status, body, contentType: 'application/json' })
    Object.assign(receipt, { status, fulfilled: true, responseBytes: Buffer.byteLength(body) })
  }
  await context.route('**/api/**', async (route, request) => {
    const url = new URL(request.url())
    if (url.pathname === '/api/calls/incoming') return route.fulfill({ json: { data: [] } })
    const kind = classify(url)
    if (!kind) return route.fallback()
    const receipt = { kind, phase, fulfilled: false, status: null, responseBytes: null }
    attempts.push(receipt)
    if (phase === 'held') await new Promise((resolve) => waiting.add(resolve))
    await fulfill(route, kind, receipt)
  })
  // Keep both existing stream lanes attached and idle. The only publication is
  // an idless gap on the global lane; no thread gap or synthetic revision exists.
  await context.addInitScript(() => {
    const native = window.fetch.bind(window)
    const streams = new Map()
    window.__perf07GlobalGap = { streams: [], frames: [], publish: () => {
      const controller = streams.get('/api/events/stream')
      if (!controller) throw new Error('Global stream is not attached')
      controller.enqueue(new TextEncoder().encode(
        'event: realtime.gap\ndata: {"reason":"replay_scope_missing"}\n\n'))
      window.__perf07GlobalGap.frames.push({ lane: '/api/events/stream', event: 'realtime.gap' })
    } }
    window.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.origin)
      if (url.pathname !== '/api/events/stream' && !/^\/api\/threads\/[^/]+\/stream$/.test(url.pathname)) {
        return native(input, init)
      }
      return new Response(new ReadableStream({ start(controller) {
        streams.set(url.pathname, controller)
        window.__perf07GlobalGap.streams.push(url.pathname)
        init?.signal?.addEventListener('abort', () => {
          if (streams.get(url.pathname) === controller) streams.delete(url.pathname)
          try { controller.error(new DOMException('Aborted', 'AbortError')) } catch { /* already retired */ }
        }, { once: true })
      } }), { headers: { 'content-type': 'text/event-stream' } })
    }
  })
  const release = () => { for (const done of waiting) done(); waiting.clear() }
  return { ...base, attempts, readPaths, rootId: roots[0].id, threadId,
    hold: () => { phase = 'held' }, refuse: () => { phase = 'refused'; release() },
    recoverRestricted: () => { phase = 'recovered'; release() },
    cleanup: () => { phase = 'refused'; release() },
    routes: { activity: '/threads', history: `/channels/${channels[0].id}`,
      replies: `/channels/${channels[0].id}/threads/${threadId}/replies/${roots[0].id}` },
    markers: { activity: 'PERF07 private root 1', history: 'PERF07 private root 40',
      replies: 'PERF07 private reply 1/30' },
  }
}
