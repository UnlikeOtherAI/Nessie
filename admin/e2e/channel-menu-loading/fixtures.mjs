import { channels, createReadCacheFixtures, ids } from '../read-cache/fixtures.mjs'

const uuid = (n) => `77777777-7777-4777-8777-${String(n).padStart(12, '0')}`
const at = new Date(Date.now() - 60_000).toISOString()
export const agents = Array.from({ length: 5 }, (_, i) => ({
  id: uuid(i + 1), name: i === 0 ? 'CTO' : `Colleague ${i + 1}`, role: 'Assistant',
  status: 'idle', visibility: 'team', lastActivityAt: at, todosEnabled: false,
  ...(i === 0 ? { provider: 'local/ollama' } : {}),
  createdAt: at, updatedAt: at, channelIds: [uuid(i + 11)],
}))
const rooms = agents.map((agent) => ({
  ...channels[0], id: agent.channelIds[0], defaultThreadId: uuid(agents.indexOf(agent) + 21),
  label: agent.name, slug: null, type: 'dm', visibility: 'private', scope: undefined, lastMessageAt: at,
}))
export const emptyAssistant = {
  ...agents.at(-1), name: 'Personal Assistant', agentKind: 'personal_assistant', systemManaged: true,
}
const assistantRoom = {
  ...rooms.at(-1), label: emptyAssistant.name, systemChannelType: 'personal_assistant', lastMessageAt: null,
}
export const assistantThreadId = assistantRoom.defaultThreadId
/**
 * The CTO's second and third conversations are ones a source reports into: a
 * schedule's and a project's. The server lists them only when asked for
 * `bound=only` (the DM's Ongoing section), and the rest only for `bound=exclude`.
 */
const ONGOING_SOURCES = new Map([[1, { kind: 'schedule' }], [2, { kind: 'project' }]])
const isOngoing = (agent, index) => agent === agents[0] && ONGOING_SOURCES.has(index)
export const conversation = (agent, index) => ({
  id: uuid(100 + agents.indexOf(agent) * 100 + index), agentId: agent.id,
  title: `${agent.name} conversation ${index + 1}`, titleIsDefault: false,
  source: isOngoing(agent, index) ? ONGOING_SOURCES.get(index) : null, isGeneral: false,
  channel: { id: agent.channelIds[0], label: agent.name, type: 'dm', systemChannelType: null, projectName: null },
  lastActivityAt: new Date(Date.parse(at) - (index < 4 ? index * 1000 : (index + 3) * 86_400_000)).toISOString(),
  unreadCount: index === 0 ? 2 : 0, ticket: null, document: null, createdAt: at,
})

/** Real app and HTTP adapters; all data is synthetic and all delays are controlled here. */
export const channelMenuFixture = ({ includeEmptyAssistant = false, ...options } = {}) => {
  const base = createReadCacheFixtures(options)
  let release
  let held = new Promise((done) => { release = done })
  const failed = new Set()
  let olderChatsUnavailable = false
  let revision = 0
  const requests = []
  let releaseAvailability
  let availabilityHeld = new Promise((done) => { releaseAvailability = done })
  const availabilityRequests = []
  const respond = async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname
    const json = (data) => route.fulfill({ json: { data } })
    if (path === '/api/v1/agents' || path === '/api/v1/agents/all') {
      return json(includeEmptyAssistant ? [...agents.slice(0, -1), emptyAssistant] : agents)
    }
    if (path === '/api/v1/messaging/channels') {
      return json([...channels, ...(includeEmptyAssistant ? [...rooms.slice(0, -1), assistantRoom] : rooms)])
    }
    if (includeEmptyAssistant && path === '/api/v1/messaging/personal-assistant') {
      return json({ agent: emptyAssistant, channel: assistantRoom })
    }
    if (includeEmptyAssistant && path === `/api/v1/messaging/channels/${assistantRoom.id}`) {
      return json({ access: 'full', channel: assistantRoom, viewerIsMember: true })
    }
    if (path === '/api/v1/messaging/favorites') return json([])
    if (path === `/api/v1/agents/${agents[0].id}/availability`) {
      availabilityRequests.push(path)
      if (availabilityHeld) await availabilityHeld
      return route.fulfill({ status: 404, json: {
        error: { code: 'AGENT_NOT_FOUND', message: 'Agent not found' },
      } })
    }
    const summary = /^\/api\/v1\/agents\/([^/]+)\/conversation-summaries$/u.exec(path)
    if (summary) {
      const bound = url.searchParams.get('bound')
      const record = { agentId: summary[1], bound, cursor: url.searchParams.get('cursor'), settled: false }
      requests.push(record)
      if (held) await held
      record.settled = true
      if (failed.has(record.agentId) || (olderChatsUnavailable && record.cursor && bound === 'exclude')) {
        return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Try again' } } })
      }
      const agent = agents.find((row) => row.id === summary[1])
      const offset = Number(url.searchParams.get('cursor') ?? 0)
      const limit = Number(url.searchParams.get('limit') ?? 25)
      const total = agent && (!includeEmptyAssistant || agent.id !== emptyAssistant.id) ? 20 : 0
      const rows = Array.from({ length: total }, (_, i) => ({
        ...conversation(agent, i), ...(revision && i === 0 ? { title: `${agent.name} updated conversation` } : {}),
      })).filter((_, i) => (bound === 'only') === isOngoing(agent, i))
      const count = rows.length
      const data = rows.slice(offset, offset + limit)
      const hasMore = offset + limit < count
      return route.fulfill({ json: { data, meta: {
        hasMore, nextCursor: hasMore ? String(offset + limit) : null, prevCursor: null,
      } } })
    }
    const standing = /^\/api\/v1\/agents\/threads\/([^/]+)\/conversation$/u.exec(path)
    if (standing) {
      const row = agents.flatMap((agent) => Array.from({ length: 20 }, (_, i) => conversation(agent, i)))
        .find((item) => item.id === standing[1])
      if (row) return json({ ...row, ...(revision ? { title: `${row.channel.label} updated conversation` } : {}),
        startedByUserId: ids.user, lastMessagePreview: null,
        activeRun: null, lastRunOutcome: null })
    }
    const messages = /^\/api\/v1\/messaging\/threads\/([^/]+)\/messages$/u.exec(path)
    if (messages && messages[1] === conversation(agents[0], 0).id) return route.fulfill({ json: {
      data: [{ id: uuid(900), threadId: messages[1], role: 'user', userId: ids.user,
        content: 'CTO detail message', createdAt: at, reactions: [], agentId: null, rootMessageId: null }],
      meta: { hasMore: false, nextCursor: null, prevCursor: null },
    } })
    return base.respond(route)
  }
  return {
    availabilityRequests, requests, respond,
    releaseAvailability: () => { const open = releaseAvailability; availabilityHeld = null; open?.() },
    release: () => { const open = release; held = null; open?.() },
    fail: () => { for (const agent of agents) failed.add(agent.id) },
    olderChatsUnavailable: (failed) => { olderChatsUnavailable = failed },
    recover: (id) => { if (id) failed.delete(id); else failed.clear() },
    refresh: () => { revision += 1; held = new Promise((done) => { release = done }) },
  }
}
