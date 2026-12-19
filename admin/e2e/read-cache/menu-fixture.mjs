import { agents, channelMenuFixture, conversation } from '../channel-menu-loading/fixtures.mjs'
import { board, channels, ids, sidebar, task } from './fixtures.mjs'
import { AgentConversationSummarySchema, ChannelDirectoryEntrySchema, ChannelRecordSchema,
  ConversationReminderListSchema, DocumentStreamListResponseSchema, EntityRelatedResponseSchema,
  TaskAttachmentListSchema, TaskCommentListSchema, TaskEvalsRecordSchema, TaskTicketWorkRecordSchema,
  ThemeSettingsSchema, UoaBillingCapabilitySchema } from '@nessie/schemas'

export { agents, board, channels, ids, task }
export const profileName = 'Avery Morgan'
export const privateBody = 'Private ticket description that must not be saved'
const uuid = (n) => `88888888-8888-4888-8888-${String(n).padStart(12, '0')}`
const at = '2026-10-16T12:00:00.000Z'
const projects = Array.from({ length: 31 }, (_, index) => ({
  id: index === 0 ? ids.project : uuid(index), organizationId: ids.org,
  name: index === 0 ? 'Delivery' : `Project ${String(index + 1).padStart(2, '0')}`,
  description: 'Product work', visibility: 'public', avatarEmoji: null, avatarAttachmentId: null,
  memberCount: 1, createdAt: at,
}))

/** Real components, synthetic HTTP data, with explicit held-response boundaries. */
export const menuSavedReadFixture = () => {
  const unexpected = []
  const onUnhandled = (route) => {
    const request = route.request()
    const key = `${request.method()} ${new URL(request.url()).pathname}`
    unexpected.push(key)
    console.error('Unexpected saved-read fixture route', key)
    return route.fulfill({ status: 501, json: { error: { code: 'UNEXPECTED_FIXTURE_ROUTE', message: key } } })
  }
  const source = channelMenuFixture({ onUnhandled })
  source.release()
  let barrier = null
  let release
  let status = 200
  let revision = 0
  let detailRevision = 0
  let detailTitle = null
  let taskStatus = 200
  let transitionBarrier = null
  let releaseTransition
  let patchBarrier = null
  let releasePatch
  let summariesOnly = false
  let user = null
  let favorites = []
  let userStatus = 200
  const pending = []
  const calls = []
  const directoryRequests = []
  const epic = { id: uuid(700), title: privateBody,
    type: { id: uuid(701), name: 'Epic', systemNameKey: 'epic', role: 'epic', color: '#8b5cf6', icon: 'epic' },
    status: 'in_progress', archivedAt: null, columnId: board.columns[0].id, progress: { total: 1, done: 0 } }
  const currentTask = () => ({ ...task, title: detailTitle ?? (revision ? 'Updated delivery ticket' : task.title),
    parentTaskId: epic.id, updatedAt: new Date(Date.parse(task.updatedAt) + detailRevision * 1000).toISOString(),
    assigneeUserId: ids.user, assigneeName: profileName, ownerName: profileName,
    purpose: privateBody, detail: privateBody, fieldValues: { [uuid(400)]: { displayName: profileName } } })
  const navigationChannels = [
    ...channels,
    ...agents.map((agent, index) => ({ ...channels[0], id: agent.channelIds[0],
      defaultThreadId: uuid(900 + index), label: agent.name, type: 'dm', visibility: 'private',
      scope: undefined, lastMessageAt: new Date().toISOString() })),
    { ...channels[0], id: sidebar.personDmId, defaultThreadId: sidebar.personDmThreadId,
      label: 'Jakub Rafaj', type: 'dm', visibility: 'private', scope: undefined,
      dmUserId: sidebar.personId, lastMessageAt: new Date().toISOString() },
  ]
  const respond = async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname
    calls.push(path)
    const json = (data) => route.fulfill({ json: { data } })
    const method = route.request().method()
    // Writes must have an explicit contract. Never let one fall through to a
    // matching read in this fixture, the channel menu or the shared app shell.
    if (method === 'POST' && (path === '/api/v1/identity/presence/heartbeat'
      || path === '/api/v1/identity/push-surfaces/heartbeat')) return json({ ok: true })
    // /channels opens General. It can acknowledge that feed, never mark a
    // different thread, a reply or an unread message in this scenario.
    if (method === 'POST' && path === `/api/v1/messaging/threads/${channels[0].defaultThreadId}/read`) {
      const body = route.request().postDataJSON()
      if (body && Object.keys(body).every((key) => key === 'preserveUnreadMarks' && body[key] === true)) {
        return json({ ok: true })
      }
      return onUnhandled(route)
    }
    if (path === `/api/v1/messaging/dm/${sidebar.personId}` && method === 'POST') {
      return json(ChannelRecordSchema.parse(navigationChannels.find((channel) => channel.id === sidebar.personDmId)))
    }
    if (path === `/api/v1/tasks/${task.id}/transition` && method === 'POST') {
      pending.push(path)
      if (transitionBarrier) await transitionBarrier
      return route.fulfill({ status: 503,
        json: { error: { code: 'TRANSITION_REJECTED', message: 'Transition rejected' } } })
    }
    if (path === `/api/v1/tasks/${task.id}` && method === 'PATCH') {
      const patch = route.request().postDataJSON()
      if (Object.keys(patch).length !== 1 || typeof patch.title !== 'string') {
        unexpected.push(`PATCH ${path} unsupported payload`)
        return route.fulfill({ status: 501, json: { error: { code: 'UNEXPECTED_FIXTURE_PATCH' } } })
      }
      if (patchBarrier) await patchBarrier
      detailTitle = patch.title
      detailRevision += 1
      return json(currentTask())
    }
    if (method !== 'GET') return onUnhandled(route)
    if (user && path === '/api/auth/me') return route.fulfill({ json: { data: {
      auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local' },
      context: { bootstrapMode: false, organizationId: ids.org, projectId: ids.project, teamId: ids.team },
      session: { issuedAt: at, sessionId: uuid(990) },
      user: { id: user, displayName: 'Another reader', email: 'another@example.test',
        roleIds: ['owner'], superAdmin: false, preferences: { navigationStyle: 'tree' } },
    } } })
    // ThemeProvider gates the entire signed-in tree on these two appearance
    // reads. Let it mount while the menu, directory and board reads stay held.
    const startup = path.startsWith('/api/auth/') || path.endsWith('/stream')
      || path === '/api/v1/identity/organizations/current' || path === '/api/v1/identity/themes'
    if (barrier && !startup && (!summariesOnly || path.endsWith('/conversation-summaries'))) {
      pending.push(path); await barrier
    }
    if (path === '/api/v1/tasks/shared-boards') return json([])
    if (path === `/api/v1/tasks/${task.id}/live-verification`) return json(null)
    if (path === `/api/v1/tasks/${task.id}/evals`) {
      return json(TaskEvalsRecordSchema.parse({ taskId: task.id, evals: [], progress: null }))
    }
    if (path === `/api/v1/knowledge/tasks/${task.id}/links`) return json([])
    if (path === '/api/v1/messaging/related' && url.searchParams.get('id') === task.id) {
      const group = url.searchParams.get('links')
      return json(EntityRelatedResponseSchema.parse({
        seed: { kind: url.searchParams.get('kind'), id: task.id },
        groups: [{ group, state: 'empty', labelKey: `groups.${group}` }],
      }))
    }
    if (path === '/api/v1/messaging/favorites') return json(favorites)
    if (path === '/api/v1/identity/users' && userStatus !== 200) return route.fulfill({ status: userStatus,
      json: { error: { code: 'FORBIDDEN', message: 'Directory access refused' } } })
    for (const channel of navigationChannels) {
      if (path === `/api/v1/messaging/channels/${channel.id}`) return json(ChannelDirectoryEntrySchema.parse({
        access: 'full', channel, viewerIsMember: true,
      }))
      if (path === `/api/v1/messaging/channels/${channel.id}/call`) return json(null)
      if (path === `/api/v1/messaging/threads/${channel.defaultThreadId}/reminders`) return json(
        ConversationReminderListSchema.parse({ reminders: [], nextCursor: null }))
      if (path === `/api/v1/messaging/threads/${channel.defaultThreadId}/document-streams`) return json(
        DocumentStreamListResponseSchema.parse({ sessions: [] }))
      if (path === `/api/v1/messaging/threads/${channel.defaultThreadId}/thinking`) return json({ runs: [] })
    }
    if (path === '/api/v1/knowledge/messages/11111111-1111-4111-8111-000000000030/attachments'
      || path === '/api/v1/knowledge/messages/11111111-1111-4111-8111-000000000031/attachments') return json([])
    if (path === '/api/auth/accounts') return json({ accounts: [] })
    if (path === '/api/v1/billing-platform/announcements/banner') return json(null)
    if (path === '/api/v1/identity/presence') return json({ users: [] })
    if (path === '/api/v1/identity/themes') return json(ThemeSettingsSchema.parse({
      themes: [], organizationDefault: null, teamDefault: null, effectiveDefault: 'system',
      canManageOrganization: false, canManageTeam: false,
    }))
    if (path === '/api/v1/billing-platform/billing/capability') return json(UoaBillingCapabilitySchema.parse({
      canManageBilling: false, canReadTeamUsage: false, canReadStatement: false,
      scope: { organisationId: ids.org, teamId: ids.team, userId: user ?? ids.user, tokenVersion: 0 },
    }))
    if (['/api/v1/messaging/alerts', '/api/v1/integrations/products', '/api/v1/tasks', '/api/v1/integrations/dashboards',
      '/api/v1/knowledge/recent-pages', `/api/v1/tasks/projects/${ids.project}/sources`,
      `/api/v1/tasks/projects/${ids.project}/fields`, `/api/v1/knowledge/tasks/${task.id}/pages`,
      `/api/v1/tasks/projects/${ids.project}/boards/${board.id}/labels`].includes(path)) return json([])
    if (path === `/api/v1/tasks/projects/${ids.project}/boards/${board.id}/types`) return json({ types: [] })
    if (path === `/api/v1/tasks/${task.id}/attachments`) return json(TaskAttachmentListSchema.parse({ attachments: [] }))
    const summary = /^\/api\/v1\/agents\/([^/]+)\/conversation-summaries$/u.exec(path)
    if (summary) {
      const agent = agents.find((row) => row.id === summary[1])
      const offset = Number(url.searchParams.get('cursor') ?? 0)
      const limit = Number(url.searchParams.get('limit') ?? 25)
      // Distinct data for the two cached keys. An Ongoing read must never
      // replace the first page of Chats, even on a reload with both held.
      const rows = !agent ? [] : url.searchParams.get('bound') === 'only'
        ? [AgentConversationSummarySchema.parse({
          ...conversation(agent, 20), title: `${agent.name} weekly report`, source: { kind: 'schedule' },
        })] : Array.from({ length: 20 }, (_, index) =>
        AgentConversationSummarySchema.parse({
          ...conversation(agent, index), source: null, ticket: null, document: null,
          lastActivityAt: new Date(Date.now() - (index < 5 ? index * 60_000 : (index + 3) * 86_400_000)).toISOString(),
        }))
      const more = rows.length > offset + limit
      return route.fulfill({ json: { data: rows.slice(offset, offset + limit), meta: {
        hasMore: more, nextCursor: more ? String(offset + limit) : null, prevCursor: null,
      } } })
    }
    if (path === '/api/v1/tasks/projects') return json(projects)
    if (path === '/api/v1/messaging/channels') return json(navigationChannels)
    if (path === '/api/v1/tasks/projects/directory') {
      directoryRequests.push(Object.fromEntries(url.searchParams))
      if (status !== 200) return route.fulfill({ status, json: { error: { code: 'READ_FAILED', message: 'Try again' } } })
      const limit = Number(url.searchParams.get('limit') ?? 25)
      const cursor = Number(url.searchParams.get('cursor') ?? 0)
      const offset = url.searchParams.get('direction') === 'backward' ? Math.max(0, cursor - limit) : cursor
      const rows = projects.slice(offset, offset + limit).map((project) => ({
        access: 'full', id: project.id, name: project.name, description: project.description,
        visibility: project.visibility, project, viewerIsMember: true,
        members: [{ userId: ids.user, displayName: profileName,
          avatarUrl: null, avatarAttachmentId: null }],
      }))
      return route.fulfill({ json: { data: rows, meta: {
        hasMore: offset + limit < projects.length,
        nextCursor: offset + limit < projects.length ? String(offset + limit) : null,
        prevCursor: offset ? String(offset) : null, total: projects.length,
      } } })
    }
    if (path.includes('/boards/') && path.endsWith('/tasks')) {
      if (taskStatus !== 200) return route.fulfill({ status: taskStatus,
        json: { error: { code: 'READ_FAILED', message: 'Try again' } } })
      return json({ tasks: [currentTask()], truncated: false, epics: [epic] })
    }
    if (path === `/api/v1/tasks/${task.id}`) return json({ ...currentTask(),
      boardPlacement: { boardId: board.id, columnId: board.columns[0].id, position: 0 }, parent: null, progress: null })
    if (path === `/api/v1/tasks/${task.id}/work`) return json(TaskTicketWorkRecordSchema.parse({
      records: [], lastSkip: null, history: [], viewerCanEditBoard: true,
    }))
    if (path === `/api/v1/tasks/${task.id}/comments`) return json(TaskCommentListSchema.parse({
      comments: [], nextCursor: null, total: 0,
    }))
    if (path === `/api/v1/tasks/${epic.id}`) return json({ ...currentTask(), ...epic,
      parentTaskId: null, parent: null,
      boardPlacement: { boardId: board.id, columnId: board.columns[0].id, position: 0 } })
    if (path === `/api/v1/tasks/projects/${ids.project}/members`) return json([])
    if (path === '/api/v1/tasks/assignees') return json([])
    return source.respond(route)
  }
  return {
    calls, pending, directoryRequests, respond, unexpected,
    setFavorites: (rows) => { favorites = rows },
    refuseUsers: () => { userStatus = 403 },
    refreshDetail: (title) => { detailRevision += 1; detailTitle = title; return currentTask().updatedAt },
    hold: (onlySummaries = false) => {
      summariesOnly = onlySummaries; pending.length = 0; barrier = new Promise((done) => { release = done })
    },
    release: () => { barrier = null; release?.() },
    fail: (code = 503) => { status = code }, recover: () => { status = 200 },
    failTasks: (code = 503) => { taskStatus = code }, recoverTasks: () => { taskStatus = 200 },
    holdPatch: () => { patchBarrier = new Promise((done) => { releasePatch = done }) },
    releasePatch: () => { patchBarrier = null; releasePatch?.() },
    holdTransition: () => { transitionBarrier = new Promise((done) => { releaseTransition = done }) },
    failTransition: () => { transitionBarrier = null; releaseTransition?.() },
    update: () => { revision++ }, switchUser: () => { user = uuid(999) },
  }
}
