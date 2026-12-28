import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import {
  AddTaskDependenciesBodySchema, GroupTaskBodySchema, GroupTaskResultSchema, MeResponseSchema,
  TaskDependenciesRecordSchema, compareEpicChildren, parseTicketReference,
  type EpicSummary, type TaskRecord, type TaskTypeSummary,
} from '@nessie/schemas'

import { TaskDialog } from '../../src/components/features/projects/kanban/TaskDialog'
import { taskCreateDraftScope } from '../../src/components/features/projects/kanban/task-dialog-draft'
import { draftKey } from '../../src/hooks/useDraft'
import { removeStored } from '../../src/lib/draft-storage'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { AgentIdentityProvider } from '../../src/providers/AgentIdentityProvider'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import '../../src/styles.css'
import { loadEnglishCatalogues } from '../support/english-catalogues'
import { taskTypeFixture } from './task-types'

/**
 * Epics in the ticket dialog, over a stubbed API (docs/standards/ticket-types-
 * and-epics.md → "The ticket dialog"). The real `TaskDialog` renders the
 * ticket the address names (`?task=`), the way the board page does, so *Open
 * epic* is a real push and Back a real pop. `?scenario=` picks the first
 * ticket: `epic` (an epic of 30 tickets, 12 done — *Tickets in this epic*,
 * *Show more tickets*, *Add existing…*, *Remove from epic*, *Add ticket*) or
 * `child` (one of its tickets — the Epic field, its epics, *Open epic*, a
 * refusal on the field). Writes change the answers the reads give, so a
 * section refetches what a person would then see; every call lands on
 * `window.epicsFixture.calls`.
 */

const params = new URLSearchParams(location.search)
const scenario = params.get('scenario') ?? 'epic'

const ORG = '10000000-0000-4000-8000-000000000001'
const PROJECT = '10000000-0000-4000-8000-000000000002'
const BOARD = '10000000-0000-4000-8000-000000000003'
const COLUMN_TODO = '10000000-0000-4000-8000-000000000004'
const COLUMN_DOING = '10000000-0000-4000-8000-000000000005'
const PERSON = '20000000-0000-4000-8000-000000000001'
const TEAM = '20000000-0000-4000-8000-000000000002'
const T0 = '2026-09-28T09:00:00.000Z'
const EPIC = 'e0000000-0000-4000-8000-000000000001'
const SEARCH_EPIC = 'e0000000-0000-4000-8000-000000000002'
const MOVED_EPIC = 'e0000000-0000-4000-8000-000000000003'
const CLOSED_EPIC = 'e0000000-0000-4000-8000-000000000004'
const SHOP = 'e4000000-0000-4000-8000-000000000002'

const types = taskTypeFixture.get(`/api/v1/tasks/projects/${PROJECT}/boards/${BOARD}/types`).types
const typeNamed = (name: string): TaskTypeSummary => {
  const { color, icon, id, role, systemNameKey } = types.find((type) => type.name === name)!
  return { color, icon, id, name, role, systemNameKey }
}

const ticket = (id: string, title: string, typeName: string, extra: Partial<TaskRecord> = {}): TaskRecord => ({
  agentId: null, archivedAt: null, assigneeAgentId: null, assigneeName: null, assigneeUserId: null,
  attachmentCount: 0, boardId: BOARD, commentCount: 0, createdAt: T0, createdByUserId: PERSON, detail: null,
  dueDate: null, externalLink: null, fieldValues: {}, id, iterationId: null, labels: [], organizationId: ORG,
  ownerName: null, ownerUserId: null, parentTaskId: null, priority: 'medium', projectId: PROJECT, purpose: null,
  runId: null, status: 'inbox', storyPoints: null, title, type: typeNamed(typeName), updatedAt: T0,
  viewerCanEdit: true, ...extra,
} as unknown as TaskRecord)

const state = params.get('epicState')
const epics = [
  ticket(EPIC, 'Payments revamp', 'Epic', {
    status: state === 'failed' || state === 'cancelled' || state === 'done' ? state : 'in_progress',
    archivedAt: state === 'archived' ? T0 : null,
    fieldValues: scenario === 'retired-choice' ? { [SHOP]: 'old' } : {},
  }),
  ticket(SEARCH_EPIC, 'Search revamp', 'Epic'),
  ticket(MOVED_EPIC, 'Onboarding revamp', 'Epic'),
  ticket(CLOSED_EPIC, 'Old checkout', 'Epic', { status: 'cancelled' }),
]
// Thirty tickets, twelve done: *Show more tickets* has five more after the first 25.
const STATUSES = ['done', 'in_progress', 'inbox'] as const
let tickets: TaskRecord[] = [
  ...epics,
  ...Array.from({ length: 30 }, (_, index) => {
    const n = index + 1
    const status = n <= 12 ? 'done' : STATUSES[1 + (n % 2)]!
    return ticket(`e1000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
      n === 1 ? 'Card form' : `Payments step ${n}`, n % 3 === 0 ? 'Bug' : 'Feature',
      { parentTaskId: EPIC as TaskRecord['parentTaskId'], status: status as TaskRecord['status'] })
  }),
  ticket('e2000000-0000-4000-8000-000000000001', 'Refund flow', 'Feature'),
  ticket('e2000000-0000-4000-8000-000000000002', 'Receipts email', 'Chore'),
]
const CHILD = tickets[epics.length]!.id
const dependencyColumn = (row: TaskRecord) => row.status === 'inbox'
  ? { columnName: 'Stored default', columnSystemNameKey: 'todo' }
  : { columnName: null, columnSystemNameKey: null }
const dependsOn = new Map<string, Set<string>>()
let retryDependencies = params.get('dependencies') === 'retry'
let refuseDependency = params.get('dependencyWrite') === 'retry'
let releaseDependency: (() => void) | undefined
const dependenciesOf = (taskId: string) => {
  const related = (include: (id: string) => boolean) => tickets.flatMap((row, index) => include(row.id)
    ? [{ ...row, key: `SHOP-${index + 1}`, number: index + 1, projectName: 'Checkout', ...dependencyColumn(row) }]
    : [])
  return TaskDependenciesRecordSchema.parse({
    taskId,
    dependencies: related((id) => dependsOn.get(taskId)?.has(id) ?? false),
    blocking: related((id) => dependsOn.get(id)?.has(taskId) ?? false),
  })
}

const progressOf = (epicId: string) => {
  const held = tickets.filter((row) => row.parentTaskId === epicId && row.status !== 'cancelled')
  return { total: held.length, done: held.filter((row) => row.status === 'done').length }
}
const summaryOf = (epic: TaskRecord): EpicSummary => ({
  archivedAt: epic.archivedAt, columnId: COLUMN_DOING, id: epic.id, progress: progressOf(epic.id), status: epic.status,
  title: epic.title, type: epic.type!,
} as unknown as EpicSummary)
/** The entitled detail read: where it sits, its epic, and an epic's progress. */
const detailOf = (row: TaskRecord) => {
  const parent = row.parentTaskId ? tickets.find((candidate) => candidate.id === row.parentTaskId) : undefined
  return {
    ...row,
    boardPlacement: { boardId: BOARD, columnId: row.status === 'inbox' ? COLUMN_TODO : COLUMN_DOING, position: 0 },
    parent: parent ? summaryOf(parent) : null,
    progress: row.type?.role === 'epic' ? progressOf(row.id) : null,
  }
}

/** `GET /api/v1/tasks/search` as the route answers it: filters, then text, in pages of `limit`. */
const search = (url: URL) => {
  const query = url.searchParams
  const text = query.get('query')?.toLowerCase()
  const reference = parseTicketReference(text ?? '')
  const parent = query.get('parentTaskId')
  const isEpic = query.get('isEpic')
  const found = tickets.filter((row, index) => (
    (parent === null || (parent === 'none' ? row.parentTaskId === null : row.parentTaskId === parent))
    && (isEpic === null || (row.type?.role === 'epic') === (isEpic === 'true'))
    && (reference
      ? (!reference.abbreviation || reference.abbreviation === 'SHOP') && reference.number === index + 1
      : !text || (row.title ?? '').toLowerCase().includes(text))
  ))
  const limit = Number(query.get('limit') ?? 50)
  if (parent && parent !== 'none') found.sort(compareEpicChildren)
  const start = Number(query.get('cursor') ?? 0)
  const page = found.slice(start, start + limit).map(row =>
    query.get('includeColumn') === 'true' ? { ...row, ...dependencyColumn(row) } : row)
  const more = start + limit < found.length
  return { data: page, meta: { hasMore: more, nextCursor: more ? String(start + limit) : null, prevCursor: null } }
}

const calls: { body?: unknown; method: string; path: string }[] = []
let releaseSearch: (() => void) | undefined
let releaseCreate: (() => void) | undefined
let retrySearch = params.get('retrySearch')
Object.assign(window, { epicsFixture: { calls } })

const get = async (path: string) => {
  calls.push({ method: 'GET', path })
  const url = new URL(path, location.origin)
  const route = url.pathname
  if (taskTypeFixture.handles(route)) return taskTypeFixture.get(route)
  if (scenario === 'retired-choice' && route === `/api/v1/tasks/projects/${PROJECT}/fields`) return [{
    id: SHOP, projectId: PROJECT, name: 'Shop', type: 'select', config: {}, position: 0, showOnCard: true,
    options: [{ id: 'old', label: 'Old Town', retiredAt: T0 }, { id: 'other', label: 'Hill Road', retiredAt: T0 },
      { id: 'new', label: 'Harbour Street' }],
  }]
  if (route === '/api/v1/tasks/search') {
    if (retrySearch && url.searchParams.get('query') === retrySearch) {
      retrySearch = null
      throw new ApiClientError('Temporary failure', 'UNAVAILABLE', 503)
    }
    if (params.has('holdSearch') && url.searchParams.get('query') === params.get('holdSearch')) {
      await new Promise<void>((resolve) => { releaseSearch = resolve })
    }
    return search(url).data
  }
  if (route === '/api/v1/identity/users' || route === '/api/v1/tasks/assignees') {
    return [{ displayName: 'Ondřej Rafaj', email: 'ondrej@example.test', id: PERSON }]
  }
  if (route === '/api/v1/messaging/personal-assistant') return null
  if (route === '/api/v1/tasks/projects') return [{ id: PROJECT, memberCount: 1, name: 'Checkout', organizationId: ORG }]
  if (route === `/api/v1/tasks/projects/${PROJECT}/fields`) return [{
    id: 'e4000000-0000-4000-8000-000000000001', projectId: PROJECT, name: 'Budget', type: 'number',
    config: {}, options: [], position: 0, showOnCard: false,
  }]
  if (route === `/api/v1/tasks/projects/${PROJECT}/boards`) {
    return [{
      columns: [
        { color: null, id: COLUMN_TODO, name: 'To do', position: 0, statuses: ['inbox'] },
        { color: null, id: COLUMN_DOING, name: 'In progress', position: 1, statuses: ['in_progress'] },
      ],
      filter: {}, iconEmoji: null, id: BOARD, isDefault: true, name: 'Engineering', position: 0, projectId: PROJECT,
      style: 'cards',
    }]
  }
  if (route.endsWith('/labels')) return { labels: [] }
  if (route.endsWith('/comments')) return { comments: [], nextCursor: null, total: 0 }
  if (route.endsWith('/attachments')) return { attachments: [] }
  if (route.endsWith('/checklist')) return { steps: [] }
  if (/^\/api\/v1\/tasks\/[^/]+\/live-verification$/.test(route)) return null
  const dependencyTask = /^\/api\/v1\/tasks\/([^/]+)\/dependencies$/.exec(route)?.[1]
  if (dependencyTask) {
    if (retryDependencies) {
      retryDependencies = false
      throw new ApiClientError('Temporary failure', 'UNAVAILABLE', 503)
    }
    return dependenciesOf(dependencyTask)
  }
  if (route.endsWith('/work')) return { history: [], lastSkip: null, records: [], viewerCanEditBoard: true }
  const detail = /^\/api\/v1\/tasks\/([^/]+)$/.exec(route)
  const row = detail ? tickets.find((candidate) => candidate.id === detail[1]) : undefined
  if (row) return detailOf(row)
  return []
}

let refuseMove = params.get('reorder') === 'retry'
const reorder = (taskId: string, body: unknown) => {
  const { parentTaskId, beforeTaskId } = GroupTaskBodySchema.parse(body)
  const siblings = tickets.filter(row => row.parentTaskId === parentTaskId).sort(compareEpicChildren)
  const ids = siblings.map(row => String(row.id)).filter(id => id !== taskId)
  const before = beforeTaskId ? ids.indexOf(beforeTaskId) : ids.length
  if (parentTaskId !== EPIC || before < 0 || siblings.length === ids.length) {
    throw new Error('Unexpected epic reorder')
  }
  if (refuseMove) {
    refuseMove = false
    throw new ApiClientError('The group changed', 'GROUP_CHANGED', 409)
  }
  ids.splice(before, 0, taskId)
  // Keep the array that assigns stable ticket numbers in place. Search sorts by parent position.
  tickets = tickets.map(row => row.parentTaskId === parentTaskId ? { ...row, parentPosition: ids.indexOf(row.id) } : row)
  return GroupTaskResultSchema.parse({
    taskId, parentTaskId, previousParentTaskId: parentTaskId, projectId: PROJECT, promotedTaskId: null,
  })
}

const write = async (method: string, path: string, body?: Record<string, unknown>) => {
  calls.push({ body, method, path })
  const route = new URL(path, location.origin).pathname
  const grouped = /^\/api\/v1\/tasks\/([^/]+)\/group$/.exec(route)
  if (method === 'POST' && grouped) return reorder(grouped[1]!, body)
  const dependency = /^\/api\/v1\/tasks\/([^/]+)\/dependencies(?:\/([^/]+))?$/.exec(route)
  if (dependency) {
    const taskId = dependency[1]!
    const ids = dependsOn.get(taskId) ?? new Set<string>()
    if (method === 'POST' && !dependency[2]) {
      const { dependsOnTaskIds } = AddTaskDependenciesBodySchema.parse(body)
      if (refuseDependency) {
        refuseDependency = false
        if (params.has('holdDependency')) {
          await new Promise<void>((resolve) => { releaseDependency = resolve })
        }
        throw new ApiClientError('Temporary failure', 'UNAVAILABLE', 503)
      }
      for (const id of dependsOnTaskIds) {
        if (!tickets.some((row) => row.id === id) || id === taskId || dependsOn.get(id)?.has(taskId)) {
          throw new Error('Unexpected fixture dependency')
        }
        ids.add(id)
      }
    } else if (method === 'DELETE' && dependency[2]) ids.delete(dependency[2])
    else throw new Error('Unexpected fixture dependency request')
    dependsOn.set(taskId, ids)
    return dependenciesOf(taskId)
  }
  if (method === 'POST' && route === '/api/v1/tasks') {
    const created = ticket(`e3000000-0000-4000-8000-${String(tickets.length).padStart(12, '0')}`,
      String(body?.title), 'Feature', { parentTaskId: (body?.parentTaskId ?? null) as TaskRecord['parentTaskId'] })
    tickets = [...tickets, created]
    // The server saved it, but the response was lost or arrived without an id.
    if (params.has('holdCreate')) await new Promise<void>((resolve) => { releaseCreate = resolve })
    if (params.get('create') === 'lost') throw new ApiClientError('Response lost', 'UNAVAILABLE', 503)
    if (params.get('create') === 'incomplete') return { title: created.title }
    return created
  }
  const target = /^\/api\/v1\/tasks\/([^/]+)$/.exec(route)?.[1]
  const row = tickets.find((candidate) => candidate.id === target)
  if (!row) return { ok: true }
  // The epic moved to another board between the list and the save: the
  // writer's locked re-check refuses it, on the field it is about.
  if (body?.parentTaskId === MOVED_EPIC) {
    throw new ApiClientError('That epic is on another board.', 'PARENT_OTHER_BOARD', 400, { field: 'parentTaskId' })
  }
  const updated = { ...row, ...body, updatedAt: new Date().toISOString() } as TaskRecord
  tickets = tickets.map((candidate) => (candidate.id === row.id ? updated : candidate))
  return updated
}

const failedCursors = new Set<string>()
const client = {
  delete: (path: string) => write('DELETE', path),
  get,
  getPage: async (path: string) => {
    const url = new URL(path, location.origin)
    if (url.pathname === '/api/v1/tasks/search') {
      calls.push({ method: 'GET', path })
      const cursor = url.searchParams.get('cursor') ?? ''
      if (scenario === 'epic-retry' && !failedCursors.has(cursor)) {
        failedCursors.add(cursor)
        throw new ApiClientError('Temporary failure', 'UNAVAILABLE', 503)
      }
      if (scenario === 'epic-denied' && cursor) {
        throw new ApiClientError('Access lost', 'FORBIDDEN', 403)
      }
      return search(url)
    }
    return { data: await get(path), meta: { hasMore: false } }
  },
  patch: (path: string, body?: Record<string, unknown>) => write('PATCH', path, body),
  post: (path: string, body?: Record<string, unknown>) => write('POST', path, body),
  put: (path: string, body?: Record<string, unknown>) => write('PUT', path, body),
} as unknown as ApiClient

/** The board page's part: the ticket the address names, in its dialog; Back is a pop. */
const TicketHost = () => {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const current = useLocation()
  useEffect(() => {
    Object.assign(window, {
      epicsFixture: { calls, address: () => current.search, back: () => navigate(-1),
        get searchPending() { return Boolean(releaseSearch) },
        releaseSearch: () => { releaseSearch?.(); releaseSearch = undefined },
        get dependencyPending() { return Boolean(releaseDependency) },
        releaseDependency: () => { releaseDependency?.(); releaseDependency = undefined },
        get createPending() { return Boolean(releaseCreate) },
        releaseCreate: () => { releaseCreate?.(); releaseCreate = undefined },
      },
    })
  }, [current.search, navigate])
  const row = tickets.find((candidate) => candidate.id === searchParams.get('task'))
  if (!row) return null
  return (
    <TaskDialog
      boardId={BOARD}
      key={row.id}
      onClose={() => navigate(`/projects/${PROJECT}/board`)}
      open
      projectId={PROJECT}
      task={row}
      taskColumnId={row.status === 'inbox' ? COLUMN_TODO : COLUMN_DOING}
    />
  )
}

const me = MeResponseSchema.parse({
  auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' },
  context: { bootstrapMode: false, channelId: null, organizationId: ORG, projectId: PROJECT, teamId: TEAM },
  session: { issuedAt: T0, sessionId: '20000000-0000-4000-8000-000000000003' },
  user: { displayName: 'Ondřej Rafaj', email: 'ondrej@example.test', id: PERSON, roleIds: ['member'] },
})
const session = { token: 'isolated-epic', me, sessionState: 'authenticated' } as AuthSessionContextValue
activateTeamContent({ apiOrigin: location.origin, userId: PERSON, organizationId: ORG, teamId: TEAM })
const draft = draftKey('task', taskCreateDraftScope({ parentTaskId: EPIC }))
if (draft) removeStored(draft)
await loadEnglishCatalogues()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AuthSessionContext.Provider value={session}>
      <ApiClientProvider client={client}>
        <AgentIdentityProvider>
          <MemoryRouter initialEntries={[`/projects/${PROJECT}/board?task=${scenario === 'child' ? CHILD : EPIC}`]}>
            <LocalBackProvider>
              <div data-ready="true" style={{ background: 'var(--main)', minHeight: '100vh' }}>
                <TicketHost />
              </div>
            </LocalBackProvider>
          </MemoryRouter>
        </AgentIdentityProvider>
      </ApiClientProvider>
    </AuthSessionContext.Provider>
  </QueryClientProvider>,
)
