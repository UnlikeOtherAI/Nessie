import { installBaselineFixture, channels, ids, uid } from '../perf-00/baseline-fixture.mjs'
import { sidebar } from '../../../read-cache/fixtures.mjs'

export { channels, ids, uid }
const at = '2026-10-16T09:00:00.000Z'
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Controlled HTTP proves client counts and races; real SQL has a separate DB gate. */
export const installShellFixture = async (context, { products = 1, news = 1,
  role = 'admin', team = 'primary', uoa = false, directoryDelay = 0, detailDelay = 0, deniedStatus = 404 } = {}) => {
  const base = await installBaselineFixture(context, { products, news, role, team, uoa })
  const requests = []
  let lastSeen = 0
  let muted = false
  let alertRead = false
  let incomingAlert = false
  const agent = { id: sidebar.agentId, name: 'CTO', role: 'Chief technology officer',
    status: 'idle', visibility: 'team', agentKind: 'shared', systemManaged: false,
    channelIds: [sidebar.dmId], createdAt: at, updatedAt: at, lastActivityAt: at,
    todosEnabled: false, browserEnabled: true, surfacePolicy: 'shared' }
  const articles = Array.from({ length: news }, (_, index) => ({ id: uid(21_000 + index),
    title: `Performance news ${index + 1}`, body: `Article ${index + 1} body. `.repeat(1000),
    imageUrl: null, youtubeUrl: null, youtubeId: null, publishedAt: at,
    publicationVersion: news - index, createdAt: at, updatedAt: at }))
  const newest = () => articles[0] ? { id: articles[0].id, title: articles[0].title,
    publicationVersion: articles[0].publicationVersion } : null
  const attention = () => ({ newest: newest(), unreadCount: articles.filter((row) =>
    row.publicationVersion > lastSeen).length, notificationsMuted: muted })
  const omitted = { ...channels[0], id: uid(40_001), defaultThreadId: uid(40_002), label: 'Performance product 1',
    type: 'dm', systemChannelType: 'external_agent', visibility: 'private', slug: null }
  const alerts = () => [{ id: uid(50_001), kind: 'mention', messageId: null, rootMessageId: null,
    threadId: null, channelId: channels[0].id, channelLabel: 'General', projectId: ids.project,
    taskId: null, knowledgePageId: null, triggerId: null, boardSourceId: null, workflowRunId: null,
    callId: null, metadata: null, actorUserId: ids.user, actorAgentId: null,
    actorDisplayName: 'Performance colleague', readAt: alertRead ? at : null, createdAt: at }]
    .flatMap((row) => incomingAlert ? [row, { ...row, id: uid(50_002), actorUserId: uid(50_003),
      actorDisplayName: 'Incoming performance colleague' }] : [row])
  await context.addInitScript(() => {
    const original = window.fetch.bind(window)
    window.fetch = (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input.url ?? String(input), window.location.href)
      if (url.pathname !== '/api/events/stream') return original(input, init)
      return Promise.resolve(new Response(new ReadableStream({
        start(controller) { window.__perfShellEvents = controller },
      }), { headers: { 'content-type': 'text/event-stream' } }))
    }
  })
  await context.route('**/api/**', async (route, request) => {
    const url = new URL(request.url())
    const path = url.pathname
    const json = (data, meta) => {
      requests.push({ path, method: request.method(), bytes: Buffer.byteLength(JSON.stringify(data)),
        limit: url.searchParams.get('limit') })
      return route.fulfill({ json: { data, ...(meta ? { meta } : {}) } })
    }
    if (path === '/api/channels') {
      await pause(directoryDelay)
      return json(team === 'independent' ? [] : channels)
    }
    if ([...channels, omitted].some((channel) => path === `/api/channels/${channel.id}`)) {
      await pause(detailDelay)
      const channel = [...channels, omitted].find((row) => path === `/api/channels/${row.id}`)
      return json({ access: 'full', channel, viewerIsMember: true })
    }
    if (path === `/api/channels/${uid(99_999)}`) return route.fulfill({ status: deniedStatus,
      json: { error: deniedStatus === 403 ? { code: 'FORBIDDEN', message: 'Channel is not available' }
        : { code: 'CHANNEL_NOT_FOUND', message: 'Channel not found' } } })
    if (path === `/api/threads/${omitted.defaultThreadId}/messages`) return json([{
      id: uid(40_003), threadId: omitted.defaultThreadId, role: 'user', userId: ids.user,
      content: 'Omitted integration conversation', agentId: null, createdAt: at,
      reactions: [], rootMessageId: null,
    }], { hasMore: false, nextCursor: null, prevCursor: null })
    if (path === '/api/agents/directory') return json(team === 'independent' ? [] : [agent])
    if (path === `/api/agents/${agent.id}`) return json({ ...agent,
      systemPrompt: 'Stored configuration instructions', toolPolicy: { browser_open: true }, effort: 'medium' })
    if (path === '/api/integrations/product-surfaces') return json(Array.from({ length: products }, (_, index) => ({
      slug: `performance-product-${index + 1}`, name: `Performance product ${index + 1}`,
      summary: 'Synthetic service.',
      capabilities: [], accountLink: null, teamEnablement: null, mcpInstallation: null, surfaces: [],
    })))
    if (path === '/api/news/attention') return json(attention())
    if (path === '/api/news') return json({ articles, ...attention() })
    if (path === '/api/news/archive') {
      const limit = Number(url.searchParams.get('limit') ?? 25)
      const version = Number(url.searchParams.get('cursor') ?? news + 1)
      const backward = url.searchParams.get('direction') === 'backward'
      const candidates = articles.filter((row) => backward
        ? row.publicationVersion > version : row.publicationVersion < version)
      const selected = backward ? candidates.slice(-limit) : candidates.slice(0, limit)
      const more = candidates.length > limit
      return json(selected, { hasMore: backward || more,
        nextCursor: (backward || more) && selected.length ? String(selected.at(-1).publicationVersion) : null,
        prevCursor: version <= news && selected.length ? String(selected[0].publicationVersion) : null })
    }
    if (path === '/api/news/read') { lastSeen = Math.max(lastSeen, request.postDataJSON().throughVersion); return json({}) }
    if (path === '/api/news/preferences') { muted = request.postDataJSON().notificationsMuted; return json({ notificationsMuted: muted }) }
    if (path === '/api/alerts/summary') return json({ unreadCount: alertRead ? 0 : incomingAlert ? 2 : 1,
      assignedWork: { projects: {}, total: 0 }, knowledge: { projects: {}, total: 0 } })
    if (path === '/api/alerts') return json(alerts(), { hasMore: false, nextCursor: null, prevCursor: null })
    if (path === '/api/alerts/read') { alertRead = true; return json({ read: 1, unreadCount: 0 }) }
    return route.fallback()
  })
  return { ...base, requests, omitted,
    addIncomingAlert: () => { incomingAlert = true; alertRead = false },
    readVersion: () => lastSeen,
    newsMuted: () => muted,
    candidate: () => requests.some(({ path }) => path === '/api/agents/directory'),
    evidence: { ...base.evidence, directoryDelay, detailDelay, deniedStatus,
      proofLimit: 'Controlled HTTP only; UOA-shaped fixture is not live UOA authorization evidence.' } }
}
