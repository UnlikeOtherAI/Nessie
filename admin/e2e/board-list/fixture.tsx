import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import type { EpicSummary, TaskTypeRecord, TaskTypeSummary } from '@nessie/schemas'

import { TaskDialog } from '../../src/components/features/projects/kanban/TaskDialog'
import type { BoardRecord, BoardTaskRecord } from '../../src/facades/boards/hooks'
import { initializeLocalization, LANGUAGE_STORAGE_KEY } from '../../src/i18n/i18n'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { ProjectBoardTab } from '../../src/pages/project/ProjectBoardTab'
import { AgentIdentityProvider } from '../../src/providers/AgentIdentityProvider'
import { AuthSessionProvider } from '../../src/providers/AuthSessionProvider'
import '../../src/styles.css'

/**
 * The board's List view over a stubbed API (docs/standards/ticket-types-and-
 * epics.md → "The List view"): the real `ProjectBoardTab` → `BoardListView`,
 * at `?view=list`, with every other search param of this page passed to the
 * board's own address (`type=`, `archived=shown`). `?scenario=` picks the
 * board: `kanban` — three epics (one holding four tickets, one of them
 * archived, one holding two, one holding none), two tickets in no epic, a
 * ticket whose epic the read's cap left out, and an archived ticket — or
 * `scrum`, whose active sprint holds two epics' tickets and neither epic.
 * `untyped` has two unassigned cards without a ticket type.
 * Nothing clears this device's storage unless `&fresh=1`, so a fold survives
 * a reload. The `+` on an epic opens the real create dialog with that epic
 * preset; a row's open lands on `window.boardList.opened`.
 */

const params = new URLSearchParams(location.search)
const scenario = params.get('scenario') ?? 'kanban'
try {
  if (params.get('fresh') === '1') window.localStorage.clear()
  window.localStorage.setItem(LANGUAGE_STORAGE_KEY, 'en-GB')
} catch {
  // Without storage the folds are not remembered, which is the point of one proof.
}
const theme = params.get('theme')
if (theme) document.documentElement.dataset.theme = theme

const ORG = 'b0000000-0000-4000-8000-000000000001'
const PROJECT = 'b0000000-0000-4000-8000-000000000002'
const BOARD = 'b0000000-0000-4000-8000-000000000003'
const SPRINT = 'b0000000-0000-4000-8000-000000000004'
const TODO = 'b1000000-0000-4000-8000-000000000001'
const DOING = 'b1000000-0000-4000-8000-000000000002'
const DONE = 'b1000000-0000-4000-8000-000000000003'
const T0 = '2026-09-28T09:00:00.000Z'

const typeRecord = (n: number, name: string, icon: string, color: string, role = 'standard'): TaskTypeRecord => ({
  boardId: BOARD, color, icon, id: `b2000000-0000-4000-8000-00000000000${n}`, name, position: n - 1, role,
  systemNameKey: name.toLowerCase(), taskCount: 0,
} as unknown as TaskTypeRecord)
const types = [
  typeRecord(1, 'Bug', 'bug', '#ef4444'),
  typeRecord(2, 'Feature', 'feature', '#22c55e'),
  typeRecord(3, 'Epic', 'epic', '#8b5cf6', 'epic'),
]
const summaryOf = (name: string): TaskTypeSummary => {
  const { color, icon, id, role, systemNameKey } = types.find((type) => type.name === name)!
  return { color, icon, id, name, role, systemNameKey } as TaskTypeSummary
}

const board: BoardRecord = {
  archivedAt: null,
  columns: [
    { boardId: BOARD, category: 'todo', id: TODO, name: 'To do', position: 0, stateBindings: [], systemNameKey: null },
    { boardId: BOARD, category: 'in_progress', id: DOING, name: 'In progress', position: 1, stateBindings: [], systemNameKey: null },
    { boardId: BOARD, category: 'done', id: DONE, name: 'Done', position: 2, stateBindings: [], systemNameKey: null },
  ],
  filter: { sources: 'all' }, iconEmoji: null, id: BOARD, isDefault: true, name: 'Delivery', position: 0,
  projectId: PROJECT, systemNameKey: null,
} as unknown as BoardRecord

const COLUMN_OF = { done: DONE, inbox: TODO, in_progress: DOING } as const
type Status = keyof typeof COLUMN_OF
const id = (n: number) => `b3000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const card = (
  n: number,
  title: string,
  typeName: string | null,
  status: Status,
  extra: Partial<BoardTaskRecord> = {},
): BoardTaskRecord => ({
  agentId: null, archivedAt: null, assigneeAgentId: null, assigneeName: n % 2 ? 'Jana Nováková' : null,
  assigneeUserId: n % 2 ? 'b4000000-0000-4000-8000-000000000001' : null, attachmentCount: 0, boardId: BOARD,
  columnId: COLUMN_OF[status], commentCount: 0, createdAt: T0, createdByUserId: null, detail: null, dueDate: null,
  externalLink: null, fieldValues: {}, id: id(n), iterationId: null, labels: [], organizationId: ORG,
  ownerName: null, ownerUserId: null, parentTaskId: null, position: n, priority: n % 3 ? 'medium' : 'high',
  parentPosition: extra.parentTaskId ? n : null,
  projectId: PROJECT, purpose: null, runId: null, status, storyPoints: null, title,
  type: typeName ? summaryOf(typeName) : null, updatedAt: T0, viewerCanEdit: true, ...extra,
} as unknown as BoardTaskRecord)
const inEpic = (epic: number, extra: Partial<BoardTaskRecord> = {}) =>
  ({ parentTaskId: id(epic), ...extra }) as Partial<BoardTaskRecord>
const archived = { archivedAt: T0, columnId: null } as unknown as Partial<BoardTaskRecord>
const sprint = { iterationId: SPRINT } as unknown as Partial<BoardTaskRecord>

// Epics 1–3 are cards; epic 4 is one the read's cap left out, and only its
// summary comes back, for the ticket of it that did fit.
const kanban: BoardTaskRecord[] = [
  card(1, 'Payments revamp', 'Epic', 'in_progress'),
  card(2, 'Card form', 'Feature', 'inbox', inEpic(1)),
  card(3, 'Saved cards', 'Feature', 'in_progress', inEpic(1)),
  card(4, 'Checkout crash on retry', 'Bug', 'done', inEpic(1)),
  card(5, 'Old receipts', 'Feature', 'done', inEpic(1, archived)),
  card(6, 'Search revamp', 'Epic', 'inbox'),
  card(7, 'Index titles', 'Feature', 'in_progress', inEpic(6)),
  card(8, 'Typo tolerance', 'Bug', 'inbox', inEpic(6)),
  card(9, 'Onboarding', 'Epic', 'inbox'),
  card(10, 'Update the README', null, 'inbox'),
  card(11, 'Login fails on Safari', 'Bug', 'in_progress'),
  card(12, 'Refund flow', 'Feature', 'inbox', inEpic(13)),
  card(14, 'Retire the old importer', null, 'done', archived),
]
const scrum: BoardTaskRecord[] = [
  card(2, 'Card form', 'Feature', 'inbox', inEpic(1, sprint)),
  card(3, 'Saved cards', 'Feature', 'in_progress', inEpic(1, sprint)),
  card(7, 'Index titles', 'Feature', 'in_progress', inEpic(6, sprint)),
  card(11, 'Login fails on Safari', 'Bug', 'in_progress', sprint),
]
const epic = (n: number, title: string, status: Status, progress: { done: number; total: number }): EpicSummary => ({
  archivedAt: null, columnId: COLUMN_OF[status], id: id(n), progress, status, title, type: summaryOf('Epic'),
} as unknown as EpicSummary)
const epics = [
  epic(1, 'Payments revamp', 'in_progress', { done: 2, total: 4 }),
  epic(6, 'Search revamp', 'inbox', { done: 0, total: 2 }),
  epic(9, 'Onboarding', 'inbox', { done: 0, total: 0 }),
  epic(13, 'Refunds', 'inbox', { done: 0, total: 3 }),
]
const untyped = [card(20, 'First note', null, 'inbox'), card(22, 'Second note', null, 'inbox')]
const tasks = scenario === 'untyped' ? untyped : scenario === 'scrum' ? scrum : kanban
const readEpics = scenario === 'untyped' ? [] : scenario === 'scrum' ? epics.slice(0, 2) : epics

const calls: { body?: unknown; method: string; path: string }[] = []
const boardList = { calls, opened: [] as string[] }
Object.assign(window, { boardList })

const get = async (path: string) => {
  calls.push({ method: 'GET', path })
  const route = new URL(path, location.origin).pathname
  if (route === `/api/v1/tasks/projects/${PROJECT}/boards/${BOARD}/tasks`) return { epics: readEpics, tasks, truncated: false }
  if (route === `/api/v1/tasks/projects/${PROJECT}/boards/${BOARD}/types`) return { types }
  if (route === `/api/v1/tasks/projects/${PROJECT}/boards/${BOARD}/ticket-work`) {
    return { cards: [], pickups: [], viewerCanCreateTriggers: false }
  }
  if (route === `/api/v1/tasks/projects/${PROJECT}/boards`) return [board]
  if (route === `/api/v1/tasks/projects/${PROJECT}/iterations`) {
    return [{
      boardIds: [BOARD], capacity: null, completedAt: null, endDate: null, goal: 'Take card payments', id: SPRINT,
      name: 'Sprint 14', pointsDone: 3, pointsTotal: 8, position: 0, projectId: PROJECT, startDate: null, status: 'active',
    }]
  }
  if (route === '/api/v1/tasks/projects') return [{ id: PROJECT, memberCount: 2, name: 'Checkout', organizationId: ORG }]
  if (route === '/api/v1/tasks/assignees' || route === '/api/v1/identity/users') {
    return [{ displayName: 'Jana Nováková', email: 'jana@example.test', id: 'b4000000-0000-4000-8000-000000000001' }]
  }
  if (route.endsWith('/labels')) return { labels: [] }
  const detail = /^\/api\/v1\/tasks\/([^/]+)$/.exec(route)
  const found = detail ? kanban.find((row) => row.id === detail[1]) : undefined
  if (found) return { ...found, boardPlacement: null, parent: null, progress: null }
  return []
}

const write = (method: string) => async (path: string, body?: unknown) => {
  calls.push({ body, method, path })
  return { ok: true }
}

const client = {
  delete: write('DELETE'),
  get,
  getPage: async (path: string) => ({ data: await get(path), meta: { hasMore: false } }),
  patch: write('PATCH'),
  post: write('POST'),
  put: write('PUT'),
} as unknown as ApiClient

/** The board page's part: the tab, and the create dialog its `+` opens. */
const BoardPage = () => {
  const [addingTo, setAddingTo] = useState<string | null>(null)
  return (
    <div className="h-screen">
      <ProjectBoardTab
        canModifyProject
        board={board}
        onAddToEpic={setAddingTo}
        onOpenTask={(task) => boardList.opened.push(task.id)}
        projectId={PROJECT}
      />
      {addingTo ? (
        <TaskDialog
          boardId={BOARD}
          onClose={() => setAddingTo(null)}
          open
          parentTaskId={addingTo}
          projectId={PROJECT}
        />
      ) : null}
    </div>
  )
}

const address = new URLSearchParams({ view: 'list' })
for (const [key, value] of params) if (!['scenario', 'fresh', 'theme'].includes(key)) address.set(key, value)

await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AuthSessionProvider>
      <ApiClientProvider client={client}>
        <AgentIdentityProvider>
          <MemoryRouter initialEntries={[`/projects/${PROJECT}/board?${address.toString()}`]}>
            <LocalBackProvider>
              <div data-ready="true" style={{ background: 'var(--main)', minHeight: '100vh' }}>
                <BoardPage />
              </div>
            </LocalBackProvider>
          </MemoryRouter>
        </AgentIdentityProvider>
      </ApiClientProvider>
    </AuthSessionProvider>
  </QueryClientProvider>,
)
