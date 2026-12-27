// HTTP boundary fixture for the connected-source UI. It deliberately uses the
// real router and React Query facades, while provider sync itself stays an API
// contract concern. The names make an accidental KiloMayo fixture impossible.

import { DeepTestProjectsResponseSchema, MeResponseSchema, TeamDirectoryRecordSchema } from '@nessie/schemas'

const now = '2026-09-07T09:30:00.000Z'

export const ids = {
  team: '61616161-6161-4161-8161-616161616161',
  githubSource: '91919191-9191-4191-8191-919191919191',
  agent: '11111111-1111-4111-8111-111111111111',
  board: '22222222-2222-4222-8222-222222222222',
  localBoard: '12121212-1212-4212-8212-121212121212',
  column: '33333333-3333-4333-8333-333333333333',
  connection: '44444444-4444-4444-8444-444444444444',
  organization: '55555555-5555-4555-8555-855555555555',
  project: '66666666-6666-4666-8666-866666666666',
  source: '77777777-7777-4777-8777-877777777777',
  user: '88888888-8888-4888-8888-888888888888',
  watcher: 'abababab-abab-4bab-8bab-abababababab',
  watcherAgent: 'efefefef-efef-4fef-8fef-efefefefefef',
  watcherOther: 'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd',
}

export const sourceName = 'UnlikeOtherAI QA Linear product delivery'

const envelope = (data) => ({ data })

export const createConnectedBoardSourceFixtures = () => {
  const calls = []
  const unhandled = []
  let holdMapping = false
  let pendingMapping = null
  let repositorySource = null

  const project = {
    avatarAttachmentId: null, avatarEmoji: null, channelCount: 0, createdAt: now,
    id: ids.project, memberCount: 1, name: 'UnlikeOtherAI QA', organizationId: ids.organization,
    teamCount: 1, teamId: ids.team,
  }
  const board = {
    columns: [{ boardId: ids.board, category: 'todo', id: ids.column, name: 'To do', position: 0, stateBindings: [] }],
    filter: { sources: 'all' }, iconEmoji: null, id: ids.board, isDefault: true,
    name: 'UnlikeOtherAI QA board', position: 0, projectId: ids.project,
  }
  const localBoard = {
    columns: [{ boardId: ids.localBoard, category: 'todo', id: ids.column, name: 'To do', position: 0, stateBindings: [] }],
    filter: { sources: 'all' }, iconEmoji: null, id: ids.localBoard, isDefault: false,
    name: 'UnlikeOtherAI QA local work', position: 1, projectId: ids.project,
  }
  const source = {
    boardId: ids.board, connectionId: ids.connection, connectionOwnerDisplayName: 'Alex Example', connectionOwnerUserId: ids.user,
    container: { id: 'linear-unlikeotherai-qa', name: 'UnlikeOtherAI QA' }, containerKey: 'linear-unlikeotherai-qa',
    healthDetail: null, healthReason: null, healthState: 'active', id: ids.source, itemCount: 4,
    lastErrorCode: null, lastSyncCompletedAt: now, lastSyncStartedAt: null, name: sourceName,
    pollingIntervalMinutes: 5, projectId: ids.project, provider: 'linear', syncWindowDays: 30,
    webhookActive: false, writeMode: 'read_write',
    stateMapping: [
      { category: 'todo', externalStateId: 'triage', externalStateName: 'Triage', isDefaultForCategory: true },
      { category: 'in_progress', externalStateId: 'started', externalStateName: 'Started', isDefaultForCategory: true },
    ],
  }
  const detail = {
    ...source,
    fieldMappings: [{ externalKey: 'priority', externalLabel: 'Priority', target: 'native:priority' }],
    fields: [{ key: 'priority', label: 'Priority', type: 'select' }],
    identityLinks: [
      { agentId: null, externalDisplayName: 'Alex Linear', externalUserId: 'linear-alex', id: '99999999-9999-4999-8999-999999999999', matchedBy: 'email', userId: ids.user },
      { agentId: ids.agent, externalDisplayName: 'Triage runner', externalUserId: 'linear-agent', id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', matchedBy: 'manual', userId: null },
    ],
    members: [
      { displayName: 'Alex Linear', email: 'alex@example.test', externalUserId: 'linear-alex' },
      { displayName: 'Triage runner', externalUserId: 'linear-agent' },
    ],
    states: [{ id: 'triage', name: 'Triage' }, { id: 'started', name: 'Started' }],
  }
  const me = MeResponseSchema.parse({
    auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' },
    context: {
      bootstrapMode: false, channelId: null, organizationId: ids.organization,
      projectId: ids.project, teamId: ids.team,
    },
    session: { issuedAt: now, sessionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' },
    user: { displayName: 'Alex Example', email: 'alex@example.test', id: ids.user, roleIds: ['owner'] },
  })
  const team = TeamDirectoryRecordSchema.parse({
    id: ids.team, projectId: ids.project, projectIds: [ids.project], name: 'QA team', memberCount: 1,
    createdAt: now, externallyManaged: false, callProvider: 'jitsi',
    callProviderAvailability: { google_meet: false, jitsi: true, microsoft_teams: false },
  })
  // Board watchers are people (docs/plans/2026-09-06-board-watchers.md §11).
  // The team agent shares the watcher's name, so an address bar that still
  // offered agents would show two matches for one query.
  const watcherPeople = [
    { displayName: 'UnlikeOtherAI QA watcher', email: 'qa-watcher@example.test', id: ids.watcher },
    { displayName: 'UnlikeOtherAI QA backup', email: 'qa-backup@example.test', id: ids.watcherOther },
  ]
  const teamAgents = [
    {
      agentKind: 'shared', id: ids.watcherAgent, name: 'UnlikeOtherAI QA watcher agent',
      role: 'quality', systemManaged: false, visibility: 'team',
      channelIds: [], createdAt: now, lastActivityAt: now, status: 'idle',
      todosEnabled: false, updatedAt: now,
    },
  ]
  // No agent starts work from these boards.
  const noTicketWork = { cards: [], pickups: [], viewerCanCreateTriggers: false }

  const shell = (pathname) => {
    if (pathname === '/api/v1/agents' || pathname === '/api/v1/agents/all') return teamAgents
    if (pathname === '/api/v1/identity/users') return watcherPeople
    if (pathname === '/api/v1/identity/teams') return [team]
    if (pathname === '/api/v1/identity/themes') return { themes: [], organizationDefault: null, teamDefault: null,
      effectiveDefault: 'nessie', canManageOrganization: true, canManageTeam: true }
    if (pathname === '/api/v1/integrations/deeptest/projects') return DeepTestProjectsResponseSchema.parse({
      locked: false, projects: [], waiting: [], people: [],
    })
    if (pathname === '/api/v1/messaging/channels' || pathname === '/api/v1/messaging/favorites') return []
    if (pathname === '/api/v1/integrations/products') return []
    if (pathname === '/api/v1/messaging/alerts/summary') return { assignedWork: { projects: {}, total: 0 }, knowledge: { projects: {}, total: 0 }, unreadCount: 0 }
    if (pathname === '/api/v1/messaging/threads/activity') return { hasMore: false, items: [], unreadTotal: 0 }
    if (pathname === '/api/v1/workflows/workflow-runs') return []
    if (pathname === '/api/v1/messaging/direct-messages/unread') return { items: [] }
    if (pathname === '/api/v1/messaging/personal-assistant') return null
    if (pathname === '/api/v1/messaging/alerts' || pathname === '/api/v1/identity/presence') return []
    // The shell's platform announcements: no banner, and a feed with nothing
    // in it.
    if (pathname === '/api/v1/billing-platform/announcements/banner') return null
    if (pathname === '/api/v1/billing-platform/news') return { articles: [], notificationsMuted: false, unreadCount: 0 }
    return undefined
  }

  const respond = async (route, request) => {
    const url = new URL(request.url())
    const { pathname } = url
    const method = request.method()
    calls.push({ method, pathname, search: url.search })
    const json = (data, status = 200) => route.fulfill({
      body: JSON.stringify(envelope(data)), contentType: 'application/json', status,
    })
    const shellResponse = shell(pathname)

    if (pathname === '/api/auth/me') return json(me)
    if (pathname === '/api/auth/providers') return json([])
    if (pathname === '/api/v1/identity/organizations/current') return json(null)
    if (pathname === '/api/v1/identity/presence/heartbeat' || pathname === '/api/v1/identity/push-surfaces/heartbeat') return json({})
    if (pathname === '/api/auth/me/preferences' && method === 'PATCH') return json(me)
    if (pathname === '/api/v1/messaging/events/stream') return route.fulfill({ body: '', contentType: 'text/event-stream', status: 200 })
    if (pathname.startsWith('/api/v1/identity/users/') && pathname.endsWith('/avatar')) return route.fulfill({ status: 204 })
    if (shellResponse !== undefined) return json(shellResponse)
    if (pathname === '/api/v1/tasks/projects') return json([project])
    if (pathname === `/api/v1/tasks/projects/${ids.project}/members`) return json([])
    if (pathname === `/api/v1/tasks/projects/${ids.project}/boards`) return json([board, localBoard])
    if (pathname === `/api/v1/tasks/projects/${ids.project}/boards/${ids.board}/tasks` || pathname === `/api/v1/tasks/projects/${ids.project}/boards/${ids.localBoard}/tasks`) return json({ tasks: [], truncated: false, epics: [] })
    if (pathname === `/api/v1/tasks/projects/${ids.project}/boards/${ids.board}/ticket-work` || pathname === `/api/v1/tasks/projects/${ids.project}/boards/${ids.localBoard}/ticket-work`) return json(noTicketWork)
    if (pathname === `/api/v1/tasks/projects/${ids.project}/boards/${ids.board}/watchers` && method === 'GET') return json([])
    if (pathname === `/api/v1/tasks/projects/${ids.project}/boards/${ids.board}/watchers` && method === 'PUT') {
      const body = request.postDataJSON()
      calls.at(-1).body = body
      return json(body.watchers.map((watcher, index) => ({
        addedByUserId: ids.user, boardId: ids.board, createdAt: now,
        displayName: watcherPeople.find((person) => person.id === watcher.id)?.displayName ?? 'Unknown',
        id: `dddddddd-dddd-4ddd-8ddd-${String(index).padStart(12, '0')}`,
        kind: watcher.kind, recipientId: watcher.id,
      })))
    }
    if (pathname === `/api/v1/tasks/projects/${ids.project}/sources`) return json(
      url.searchParams.get('boardId') === ids.localBoard ? repositorySource ? [repositorySource] : [] : [source],
    )
    if (repositorySource && pathname === `/api/v1/tasks/projects/${ids.project}/sources/${ids.githubSource}`) return json({
      ...repositorySource, states: repositorySource.stateMapping.map(state => ({
        id: state.externalStateId, name: state.externalStateName })),
      fieldMappings: [], fields: [], identityLinks: [], members: [],
    })
    if (pathname === `/api/v1/tasks/projects/${ids.project}/sources/${ids.source}`) return json(detail)
    if (pathname === `/api/v1/tasks/projects/${ids.project}/sources/${ids.source}/linear-boards`) {
      return json({ sourceId: ids.source, configuration: null, boards: [], projects: [], states: detail.states })
    }
    if (pathname === '/api/v1/tasks/board-sources/providers') return json([])
    if (pathname === '/api/v1/tasks/board-sources/connections') return json([])
    if (pathname === `/api/v1/tasks/projects/${ids.project}/fields`) return json([])
    if (pathname === '/api/v1/tasks/assignees') return json([{ displayName: 'Alex Example', id: ids.user }])
    if (pathname === `/api/v1/tasks/projects/${ids.project}/sources/${ids.source}/sync` && method === 'POST') return json({ ok: true })
    if (pathname === `/api/v1/tasks/projects/${ids.project}/sources/${ids.source}/mappings` && method === 'PUT') {
      const body = request.postDataJSON()
      calls.at(-1).body = body
      if (!holdMapping) return json(source)
      holdMapping = false
      await new Promise((resolve) => { pendingMapping = { reject: resolve } })
      return route.fulfill({
        body: JSON.stringify({ error: { code: 'CONFLICT', message: 'UnlikeOtherAI QA rejected this mapping.' } }),
        contentType: 'application/json', status: 409,
      })
    }
    unhandled.push({ method, pathname, search: url.search })
    return route.fulfill({ body: JSON.stringify({ error: { message: `Unhandled fixture route: ${method} ${pathname}` } }), contentType: 'application/json', status: 500 })
  }

  return {
    calls,
    detail,
    attachRepository: (input) => {
      const states = [
        ['open', 'Open', 'todo'], ['open:in_progress', 'In Progress', 'in_progress'],
        ['closed:completed', 'Closed', 'done'], ['closed:not_planned', 'Closed as not planned', 'done'],
      ]
      const seen = new Set()
      repositorySource = { ...source, boardId: input.boardId, id: ids.githubSource,
        provider: 'github', container: input.container, containerKey: 'repo:UnlikeOtherAI/product',
        name: 'UnlikeOtherAI/product', itemCount: 0, writeMode: 'read_write',
        stateMapping: states.map(([externalStateId, externalStateName, category]) => {
          const isDefaultForCategory = !seen.has(category); seen.add(category)
          return { externalStateId, externalStateName, category, isDefaultForCategory }
        }),
      }
      localBoard.columns = states.slice(0, 3).map(([externalStateId, name, category], index) => ({
        boardId: localBoard.id, category, id: `${index + 1}1313131-1313-4313-8313-131313131313`,
        name, position: index, systemNameKey: null,
        stateBindings: [{ sourceId: ids.githubSource, externalStateId }],
      }))
      return repositorySource
    },
    holdNextMapping: () => { holdMapping = true },
    rejectHeldMapping: async () => {
      if (!pendingMapping) throw new Error('mapping request was not pending')
      pendingMapping.reject()
      pendingMapping = null
    },
    respond,
    unhandled,
  }
}
