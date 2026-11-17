// The real app, with only its HTTP boundary controlled to expose loading states.
import { TeamDirectoryRecordSchema } from '@nessie/schemas'
const uuid = (n) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`
export const ids = { org: uuid(1), project: uuid(2), team: uuid(3), user: uuid(4), board: uuid(5) }
const timestamp = '2026-09-26T08:00:00.000Z'
export const board = {
  id: ids.board, projectId: ids.project, name: 'Delivery board', systemNameKey: null, iconEmoji: null,
  isDefault: true, position: 0, filter: { sources: 'all' },
  columns: [{
    id: uuid(6), boardId: ids.board, name: 'To do', iconEmoji: null, systemNameKey: null,
    category: 'todo', position: 0, stateBindings: [],
  }],
}
export const task = {
  id: uuid(7), organizationId: ids.org, projectId: ids.project, boardId: ids.board,
  iterationId: null, storyPoints: null, fieldValues: {}, externalLink: null,
  agentId: null, parentTaskId: null, type: null, runId: null, status: 'inbox', priority: 'medium',
  dueDate: null, archivedAt: null, title: 'Saved delivery ticket', purpose: null, detail: null,
  assigneeUserId: null, assigneeAgentId: null, assigneeName: null, ownerUserId: ids.user,
  ownerName: 'Reader', createdByUserId: ids.user, labels: [], commentCount: 0, attachmentCount: 0,
  viewerCanEdit: true, createdAt: timestamp, updatedAt: timestamp, columnId: uuid(6), position: 0,
}
export const channels = [8, 9].map((n) => ({
  id: uuid(n), defaultThreadId: uuid(n + 10), label: n === 8 ? 'General' : 'Planning', slug: `room-${n}`,
  type: 'standard', visibility: 'public', organizationId: ids.org, projectId: ids.project,
  projectName: 'Delivery', teamId: ids.team, teamName: 'Team', scope: 'project',
  viewerCanManage: true, viewerCanManageAgents: true, viewerIsMember: true,
  unreadCount: 0, lastMessageAt: null, createdAt: timestamp, updatedAt: timestamp,
}))

// The Channels sidebar's own reads: a starred colleague, an agent DM and its
// conversations — twenty, four from the last hour and the rest from weeks ago,
// so the Tree menu opens with four (what was said in the last two days) and
// offers Load more, and the second press reaches past its first page of fifteen.
export const sidebar = {
  agentId: uuid(42), dmId: uuid(40), dmThreadId: uuid(41),
  personId: uuid(43), personDmId: uuid(44), personDmThreadId: uuid(45),
}
const recent = new Date(Date.now() - 60 * 60 * 1000).toISOString()
const dmChannel = (id, threadId, label, extra) => ({
  ...channels[0], id, defaultThreadId: threadId, label, slug: null, type: 'dm', visibility: 'private',
  scope: undefined, lastMessageAt: recent, ...extra,
})
const dmChannels = [
  dmChannel(sidebar.dmId, sidebar.dmThreadId, 'CTO', {}),
  dmChannel(sidebar.personDmId, sidebar.personDmThreadId, 'Jakub Rafaj', { dmUserId: sidebar.personId }),
]
const agent = {
  id: sidebar.agentId, name: 'CTO', role: 'Chief technology officer', status: 'idle', visibility: 'team',
  lastActivityAt: timestamp, todosEnabled: false, createdAt: timestamp, updatedAt: timestamp,
  channelIds: [sidebar.dmId],
}
export const RECENT_CONVERSATIONS = 4
export const CONVERSATION_COUNT = 20
const conversations = Array.from({ length: CONVERSATION_COUNT }, (_, index) => ({
  id: uuid(60 + index), agentId: sidebar.agentId, title: `Saved conversation ${index + 1}`,
  titleIsDefault: false, isGeneral: false,
  channel: { id: sidebar.dmId, label: 'CTO', type: 'dm', systemChannelType: null, projectName: null },
  startedByUserId: ids.user,
  lastActivityAt: new Date(index < RECENT_CONVERSATIONS
    ? Date.parse(recent) - index * 60_000
    : Date.now() - (10 + index) * 86_400_000).toISOString(),
  lastMessagePreview: `Preview ${index + 1}`, unreadCount: 0, activeRun: null, lastRunOutcome: null,
  ticket: null, document: null, createdAt: timestamp,
}))

/** `navigationStyle`: where the reader wants an agent's conversations, as their account says. */
export const createReadCacheFixtures = ({ navigationStyle: initialStyle = 'tree', onUnhandled } = {}) => {
  let navigationStyle = initialStyle
  let release
  let barrier = null
  let userId = ids.user
  let revision = 0
  let denied = false
  let holdAll = false
  const calls = []
  const conversationQueries = []
  const pending = []
  const me = () => ({
    auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' },
    context: { bootstrapMode: false, organizationId: ids.org, projectId: ids.project, teamId: ids.team },
    session: { issuedAt: timestamp, sessionId: uuid(100) },
    user: {
      id: userId, displayName: 'Reader', email: 'reader@example.test', roleIds: ['owner'], superAdmin: false,
      preferences: { navigationStyle },
    },
  })
  const respond = async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname
    calls.push(path)
    const json = (data) => route.fulfill({ json: { data } })
    if (path === '/api/auth/me/preferences' && route.request().method() === 'PATCH') {
      navigationStyle = route.request().postDataJSON()?.navigationStyle ?? navigationStyle
    }
    if (path === '/api/auth/me' || path === '/api/auth/me/preferences') return json(me())
    if (path === '/api/auth/providers') return json([])
    if (path.endsWith('/stream')) return route.fulfill({ body: '', contentType: 'text/event-stream' })
    if (barrier && holdAll) {
      pending.push(path)
      await barrier
    }
    if (barrier && (path === '/api/projects' || path === '/api/teams' || path === '/api/channels'
      || path.includes('/boards') || path.endsWith('/messages'))) {
      pending.push(path)
      await barrier
    }
    if (path === '/api/projects') return json([{
      id: ids.project, organizationId: ids.org, name: 'Delivery', avatarEmoji: null,
      avatarAttachmentId: null, memberCount: 1, channelCount: 2, teamCount: 1, createdAt: timestamp,
    }])
    if (path === '/api/teams') return json([TeamDirectoryRecordSchema.parse({
      id: ids.team, name: 'Team', projectId: ids.project, projectIds: [ids.project], memberCount: 1,
      callProvider: 'jitsi', createdAt: timestamp, externallyManaged: false,
      callProviderAvailability: { google_meet: false, jitsi: true, microsoft_teams: false },
    })])
    if (path === '/api/channels') return json([...channels, ...dmChannels])
    if (path === '/api/agents') return json([agent])
    if (path === '/api/favorites') return json([{ targetId: sidebar.personId, targetType: 'user', createdAt: timestamp }])
    if (path === `/api/agents/${sidebar.agentId}/conversations`
      || path === `/api/agents/${sidebar.agentId}/conversation-summaries`) {
      conversationQueries.push(url.search)
      const limit = Number(url.searchParams.get('limit') ?? 25)
      // The cursor is where the next page starts.
      const offset = Number(url.searchParams.get('cursor') ?? 0)
      const rows = url.searchParams.get('channelId') === sidebar.dmId ? conversations : []
      const more = rows.length > offset + limit
      return route.fulfill({ json: {
        data: rows.slice(offset, offset + limit),
        meta: { hasMore: more, nextCursor: more ? String(offset + limit) : null, prevCursor: null },
      } })
    }
    if (path.endsWith('/conversation-suggestions')) return json({ questions: [], generatedAt: null })
    if (path === '/api/news') return json({ articles: [], unreadCount: 0, notificationsMuted: false })
    if (path === `/api/projects/${ids.project}/boards`) return json([board])
    if (path.endsWith('/tasks') && path.includes('/boards/')) {
      if (denied) return route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN', message: 'Access removed' } } })
      return json({ tasks: [{ ...task, title: revision ? 'Updated delivery ticket' : task.title }], truncated: false, epics: [] })
    }
    if (path.endsWith('/ticket-work')) return json({ cards: [], pickups: [], viewerCanCreateTriggers: false })
    if (path.endsWith('/messages')) {
      const channel = channels.find((item) => path.includes(item.defaultThreadId))
      // A DM's thread (or a conversation) holds nothing in this fixture.
      if (!channel) {
        return route.fulfill({ json: { data: [], meta: { hasMore: false, nextCursor: null, prevCursor: null } } })
      }
      return route.fulfill({ json: { data: [{
        id: uuid(channel === channels[0] ? 30 : 31), threadId: channel.defaultThreadId,
        role: 'user', userId: ids.user, content: `${channel.label} saved message`, createdAt: timestamp,
        reactions: [], agentId: null, rootMessageId: null,
      }], meta: { hasMore: false, nextCursor: null, prevCursor: null } } })
    }
    if (path === '/api/alerts/summary') return json({
      assignedWork: { projects: {}, total: 0 }, knowledge: { projects: {}, total: 0 }, unreadCount: 0,
    })
    if (path === '/api/threads/activity') return json({ hasMore: false, items: [], unreadTotal: 0 })
    if (path === '/api/threads/activity/summary') return json({ unreadTotal: 0 })
    if (path === '/api/direct-messages/unread') return json({ items: [] })
    if (path === '/api/direct-messages/unread/summary') return json({ unreadTotal: 0 })
    if (path === '/api/personal-assistant' || path === '/api/organizations/current') return json(null)
    if (path === '/api/voice/capability') return json({ available: false })
    // Appearance resolves before the first paint: an unanswered theme read holds the whole app.
    if (path === '/api/themes') return json({
      themes: [], organizationDefault: null, teamDefault: null, effectiveDefault: 'nessie',
      canManageOrganization: false, canManageTeam: false,
    })
    if (path === '/api/users') return json([
      { ...me().user, role: 'owner', createdAt: timestamp, updatedAt: timestamp, channelIds: channels.map((c) => c.id) },
      {
        id: sidebar.personId, email: 'jakub@example.test', displayName: 'Jakub Rafaj', role: 'member',
        createdAt: timestamp, updatedAt: timestamp, channelIds: [sidebar.personDmId],
      },
    ])
    // The shell's display people and agent identities: projections of the rosters above.
    if (path === '/api/users/display') return json([
      { ...me().user, role: 'owner', createdAt: timestamp, updatedAt: timestamp,
        channelIds: channels.map((c) => c.id) },
      { id: sidebar.personId, email: 'jakub@example.test', displayName: 'Jakub Rafaj', role: 'member',
        createdAt: timestamp, updatedAt: timestamp, channelIds: [sidebar.personDmId] },
    ])
    if (path === '/api/agents/identities') return json([agent])
    if (path === '/api/agents/retired-identities') return json([])
    if (path === '/api/news/summary') return json({ articles: [], unreadCount: 0, notificationsMuted: false })
    if (/^\/api\/teams\/[^/]+\/archive\/access$/u.test(path)) return json({ visible: false, canArchive: false })
    // Fixtures built on this one override member reads (rooms, people, refusals). The shell's two
    // composites therefore answer as unavailable, and the shell takes its designed member-read path.
    if (path === '/api/shell/directory' || path === '/api/shell/attention') {
      return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Composite unavailable' } } })
    }
    if (path.endsWith('/heartbeat') || path.endsWith('/read') || path.endsWith('/clear')) return json({})
    if (path.endsWith('/avatar')) return route.fulfill({ status: 204 })
    if (onUnhandled) return onUnhandled(route)
    return json([])
  }
  return {
    calls, conversationQueries, pending, respond,
    hold: () => { pending.length = 0; barrier = new Promise((done) => { release = done }) },
    // Every read but authentication waits, so what paints is what was saved.
    holdAll: () => { holdAll = true; pending.length = 0; barrier = new Promise((done) => { release = done }) },
    release: () => { barrier = null; holdAll = false; release?.() },
    update: () => { revision += 1 },
    deny: () => { denied = true },
    switchUser: () => { userId = uuid(99) },
  }
}
