import { createConnectedBoardSourceFixtures, ids } from '../connected-board-sources/fixtures.mjs'

export { ids }
export const extra = {
  dev: '10101010-1010-4010-8010-101010101010',
  all: '20202020-2020-4020-8020-202020202020',
  fallback: '30303030-3030-4030-8030-303030303030',
  task: '40404040-4040-4040-8040-404040404040',
  valid: '50505050-5050-4050-8050-505050505050',
  invalid: '60606060-6060-4060-8060-606060606060',
  history: '70707070-7070-4070-8070-707070707070',
}
const now = '2026-10-13T10:00:00.000Z'
const project = (id, name) => ({ id, name, avatarAttachmentId: null, avatarEmoji: null, channelCount: 0,
  createdAt: now, memberCount: 1, organizationId: ids.organization, teamCount: 0 })
const column = (id, name, position, state, retired = false) => ({ id, name, category: 'todo',
  systemNameKey: null, boardId: ids.board, position, sourceStateRetired: retired,
  stateBindings: [{ sourceId: ids.source, externalStateId: state }] })

/** Routed production React surfaces; synthetic provider discovery and writes never reach a real provider. */
export const createManagedFixtures = ({
  owner = true, returning = false, loading = false, unavailable = false,
} = {}) => {
  const base = createConnectedBoardSourceFixtures()
  const calls = []
  let hold
  const waiting = new Promise(resolve => { hold = resolve })
  let failed = unavailable
  let rejectSave = false
  const board = { id: ids.board, projectId: ids.project, name: 'Delivery', iconEmoji: null, isDefault: false,
    managedSourceId: ids.source, position: 1, filter: { sources: 'all' }, columns: [
      column(ids.column, 'Triage', 0, 'triage'), column(extra.invalid, 'Other workflow', 1, 'foreign'),
      column(extra.valid, 'Ready', 2, 'ready'), column(extra.history, 'Retired', 3, 'triage', true),
    ] }
  const nativeBoard = { ...board, id: ids.localBoard, name: 'Native work', isDefault: true, managedSourceId: null,
    columns: [], position: 0 }
  let configuration = returning ? {
    aggregateBoardId: extra.all, fallback: { projectId: ids.project, boardId: extra.fallback }, projectIds: ['active'],
    projectRoutes: [{ externalProjectId: 'active', externalProjectName: 'Long development project name',
      projectId: extra.dev, boardId: ids.board, archived: false },
    { externalProjectId: 'old', externalProjectName: 'Earlier completed release',
      projectId: ids.project, boardId: extra.history, archived: true }],
  } : null
  const setup = () => ({ sourceId: ids.source, configuration, boards: configuration ? [
    { id: extra.all, projectId: extra.dev, name: 'Everything visible' },
    { id: extra.fallback, projectId: ids.project, name: 'Unprojected work' },
    { id: ids.board, projectId: extra.dev, name: 'Product delivery' },
    { id: extra.history, projectId: ids.project, name: 'Old release history' },
  ] : [], projects: [
    { id: 'active', name: 'Long development project name', archived: false, state: 'started' },
    { id: 'sales', name: 'Sales launch', archived: false, state: 'started' },
    { id: 'planned', name: 'Future planned work', archived: false, state: 'planned' },
    { id: 'old', name: 'Earlier completed release', archived: false, state: 'completed' },
    { id: 'archived', name: 'Archived project', archived: true, state: 'started' },
  ], states: [{ id: 'triage', name: 'Triage' }, { id: 'ready', name: 'Ready' }] })
  const task = { id: extra.task, organizationId: ids.organization, projectId: ids.project, boardId: ids.board,
    iterationId: null, storyPoints: null, fieldValues: {}, agentId: null, parentTaskId: null, type: null,
    runId: null, status: 'inbox', priority: 'medium', dueDate: null, archivedAt: null, title: 'Move exactly once',
    purpose: 'An imported ticket with its own workflow.', detail: null, assigneeUserId: null, assigneeAgentId: null,
    assigneeName: null, ownerUserId: null, ownerName: null, createdByUserId: ids.user, labels: [],
    commentCount: 0, attachmentCount: 0, viewerCanEdit: true, createdAt: now, updatedAt: now,
    columnId: ids.column, position: 0, externalLink: { sourceId: ids.source, provider: 'linear', externalKey: 'QA-42',
      externalUrl: 'https://linear.app/example/issue/QA-42', remoteStateName: 'Triage', remoteAssigneeExternalId: null,
      remoteAssigneeDisplay: null, lastInboundAt: now, writeMode: 'read_write', validStateIds: ['triage', 'ready'] } }
  const respond = async (route, request) => {
    const url = new URL(request.url())
    const path = url.pathname
    const method = request.method()
    const json = (data, status = 200) => route.fulfill({ contentType: 'application/json',
      body: JSON.stringify({ data }), status })
    const error = (code, status) => route.fulfill({ status, contentType: 'application/json',
      body: JSON.stringify({ error: { code, message: 'Internal provider details must stay private.' } }) })
    calls.push({ path, method, body: method === 'PUT' || method === 'POST' ? request.postDataJSON() : null })
    if (path === '/api/auth/accounts') return json({ accounts: [] })
    if (path === '/api/v1/billing-platform/billing/capability') return json({ canManageBilling: false })
    if (path === `/api/v1/tasks/projects/${ids.project}/boards/${ids.localBoard}/types`) return json([])
    if (path === '/api/v1/tasks/projects') return json([project(ids.project, 'General team work'), project(extra.dev, 'Development')])
    if (path === `/api/v1/tasks/projects/${extra.dev}/members`) return json([])
    if (path === `/api/v1/tasks/projects/${extra.dev}/boards`) return json([{ ...board, projectId: extra.dev },
      { ...nativeBoard, projectId: extra.dev }, { ...board, id: extra.all, projectId: extra.dev, name: 'Everything visible' }])
    if (path === `/api/v1/tasks/projects/${ids.project}/boards`) return json([nativeBoard, board,
      { ...board, id: extra.fallback, name: 'Unprojected work' }, { ...board, id: extra.history, name: 'Old release history' }])
    if (path === `/api/v1/tasks/projects/${ids.project}/sources`) return json([{ ...base.detail, managedBoards: true,
      connectionOwnerUserId: owner ? ids.user : ids.watcher }])
    if (path === `/api/v1/tasks/projects/${ids.project}/sources/${ids.source}`) return json({ ...base.detail, managedBoards: true })
    if (path === `/api/v1/tasks/projects/${ids.project}/sources/${ids.source}/linear-boards`) {
      if (method === 'GET') {
        if (loading) { await waiting; loading = false }
        if (failed) return error('LINEAR_SETUP_UNAVAILABLE', 503)
        return json(setup())
      }
      if (rejectSave) { rejectSave = false; return error('LINEAR_DESTINATION_HAS_NATIVE_TICKETS', 409) }
      const body = request.postDataJSON()
      configuration = { aggregateBoardId: body.aggregate.boardId ?? extra.all,
        fallback: { projectId: body.fallback.projectId, boardId: body.fallback.boardId ?? extra.fallback },
        projectIds: body.projectIds, projectRoutes: body.projectRoutes.map((entry, index) => ({ ...entry,
          boardId: entry.boardId ?? (index === 0 ? ids.board : extra.history),
          externalProjectName: entry.name, archived: entry.externalProjectId === 'old' })) }
      return json(configuration)
    }
    if (path === `/api/v1/tasks/projects/${ids.project}/boards/${ids.board}/tasks`) return json({ tasks: [task], epics: [], truncated: false })
    if (path === `/api/v1/tasks/${extra.task}/move`) { task.columnId = request.postDataJSON().columnId; return json(task) }
    if (path === `/api/v1/tasks/${extra.task}`) return json({ ...task,
      boardPlacement: { boardId: ids.board, columnId: task.columnId, position: 0 } })
    if (path === `/api/v1/tasks/${extra.task}/work`) return json({ records: [], lastSkip: null, viewerCanEditBoard: true })
    if (path === `/api/v1/knowledge/tasks/${extra.task}/pages`) return json([])
    if (path === `/api/v1/tasks/${extra.task}/comments`) return json({ comments: [], nextCursor: null })
    if (path === `/api/v1/tasks/${extra.task}/attachments`) return json({ attachments: [], removed: [] })
    if (path === `/api/v1/tasks/${extra.task}/epic`) return json(null)
    if (path === `/api/v1/tasks/${extra.task}/events`) return json({ events: [], nextCursor: null })
    if (path === `/api/v1/tasks/projects/${ids.project}/boards/${ids.board}/types`
      || path === `/api/v1/tasks/projects/${ids.project}/boards/${ids.board}/labels`
      || path === `/api/v1/tasks/projects/${ids.project}/labels` || path === `/api/v1/tasks/${extra.task}/links`) return json([])
    return base.respond(route, request)
  }
  return { respond, calls, task, base, release: hold, recover: () => { failed = false },
    rejectNextSave: () => { rejectSave = true }, unhandled: base.unhandled }
}
