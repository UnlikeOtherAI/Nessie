import { createDocumentLinksFixture } from './document-links-fixture'
import { DocumentLinksNavigation, TaskDialogRouter } from './document-links-navigation'
import { BackProbe } from './back-fixture'
import { createFixtureComment, createFixtureComments } from './comments-fixture'
import { applyDelegatedFixture } from './delegated-fixture'
import { applyOverflowFixture } from './overflow-fixture'
import { AgentDocumentFixture } from './document-fixture'
import { createChecklistFixture } from './checklist-fixture'
import { createEvalsFixture } from './evals-fixture'
import { createTaskDocumentsFixture } from './documents-fixture'
import { createColumnsFixture, createFixtureBoard } from './columns-fixture'
import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { DndContext } from '@dnd-kit/core'
import { SortableContext } from '@dnd-kit/sortable'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { Route, Routes } from 'react-router-dom'
import { BoardColumnRecordSchema, type TaskAttachmentRecord, type TaskLabelRecord, type TaskRecord } from '@nessie/schemas'

import { KanbanCard } from '../../src/components/features/projects/kanban/KanbanCard'
import { TaskDialog } from '../../src/components/features/projects/kanban/TaskDialog'
import { initializeLocalization, LANGUAGE_STORAGE_KEY } from '../../src/i18n/i18n'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { BoardSettingsPage } from '../../src/pages/project/BoardSettingsPage'
import { AgentIdentityProvider } from '../../src/providers/AgentIdentityProvider'
import { AuthSessionProvider, useAuthSession } from '../../src/providers/AuthSessionProvider'
import '../../src/styles.css'
import { BoardListView } from '../../src/components/features/projects/kanban/BoardListView'
import { KanbanBoard } from '../../src/components/features/projects/kanban/KanbanBoard'
import { inactiveAssignmentRule, ticketWorkFor as ticketWorkForState, WORK_REMINDER } from './ticket-work'
import { taskTypeFixture } from './task-types'

/**
 * The real ticket dialog/card/settings render over a synthetic API transport.
 * `scenario` selects editable/read-only/creation/settings/card/document flows;
 * `work` selects worker states and `delegated=1` exercises the minimal public
 * owner projection. Comments and files come from the shared scenario factories.
 * Fetch-only session/upload bytes are intercepted by the browser runner.
 * Labels/types/columns keep their own board, including the second-board fixtures.
 */

const params = new URLSearchParams(location.search)
const scenario = params.get('scenario') ?? 'details'
const theme = params.get('theme')
if (theme) document.documentElement.dataset.theme = theme
try {
  if (params.get('keep') !== '1') {
    window.localStorage.clear()
    window.sessionStorage.clear()
  }
} catch {
  // A draft left by a previous run would change what the dialog shows.
}
if (['settings', 'columns', 'types', 'ticket', 'viewer-back'].includes(scenario)) {
  try {
    window.localStorage.setItem('nessie.admin.token', 'task-dialog-fixture')
  } catch {
    // Without storage the page renders read-only and the settings proof says so.
  }
}

const ORG = '10000000-0000-4000-8000-000000000001'
const PROJECT = '10000000-0000-4000-8000-000000000002' as TaskLabelRecord['projectId']
const BOARD = '10000000-0000-4000-8000-000000000003'
const OTHER_BOARD = '10000000-0000-4000-8000-000000000008'
// Ticket's second project, with one board of its own.
const OTHER_PROJECT = '10000000-0000-4000-8000-000000000009'
const SOLO_BOARD = '10000000-0000-4000-8000-000000000010'
const COLUMN_TODO = '10000000-0000-4000-8000-000000000004'
const COLUMN_DOING = '10000000-0000-4000-8000-000000000005'
const TASK = '10000000-0000-4000-8000-000000000006' as TaskRecord['id']
const SOURCE = '10000000-0000-4000-8000-000000000007'
const PERSON = '20000000-0000-4000-8000-000000000001' as NonNullable<TaskRecord['assigneeUserId']>
const COLLEAGUE = '20000000-0000-4000-8000-000000000002'
const AGENT = '30000000-0000-4000-8000-000000000001' as NonNullable<TaskRecord['assigneeAgentId']>
const IMAGE_ID = '40000000-0000-4000-8000-000000000001'
const PDF_ID = '40000000-0000-4000-8000-000000000002'
const LINK_ID = '40000000-0000-4000-8000-000000000003'
const FAILED_ID = '40000000-0000-4000-8000-000000000004'
const REMOVED_ID = '40000000-0000-4000-8000-000000000005'
const COMMENT_IMAGE_ID = '40000000-0000-4000-8000-000000000006'
const T0 = '2026-09-20T09:00:00.000Z'
type RemoverId = NonNullable<NonNullable<TaskAttachmentRecord['removed']>['byUserId']>

const mirrored = scenario === 'details' || scenario === 'mirrored-readonly'
const writeMode = scenario === 'mirrored-readonly' ? 'read_only' : 'read_write'

const label = (n: number, name: string, color: string, external = false, boardId = BOARD): TaskLabelRecord => ({
  boardId,
  color,
  createdAt: T0,
  external,
  id: `50000000-0000-4000-8000-00000000000${n}`,
  name,
  projectId: PROJECT,
  source: external ? { externalId: `lin-${n}`, provider: 'linear', sourceId: SOURCE } : null,
  taskCount: [12, 3, 1, 0, 5, 2, 0][n - 1] ?? 0,
  updatedAt: T0,
})

// Settings shows the source-owned case too: the name is Linear's, the colour Nessie's.
const sourceOwned = mirrored || scenario === 'settings'
let labels: TaskLabelRecord[] = [
  label(1, 'Bug', '#ef4444', sourceOwned),
  label(2, 'Frontend', '#3b82f6', sourceOwned),
  label(3, 'Performance', '#f97316'),
  label(4, 'Design', '#8b5cf6'),
  label(5, 'Backend', '#22c55e'),
  label(6, 'Needs review', '#eab308'),
  label(7, 'Customer', '#ec4899'),
]
// Another board's vocabulary: listed project-wide, never on this ticket.
const otherBoardLabels: TaskLabelRecord[] = [
  label(8, 'Research', '#14b8a6', false, OTHER_BOARD),
  label(9, 'Interview', '#64748b', false, OTHER_BOARD),
]
const summary = (record: TaskLabelRecord) =>
  ({ color: record.color, external: record.external, id: record.id, name: record.name })

const task: TaskRecord = {
  agentId: null,
  archivedAt: null,
  assigneeAgentId: null,
  assigneeName: 'Jana Nováková',
  assigneeUserId: COLLEAGUE,
  attachmentCount: 3,
  boardId: BOARD,
  commentCount: 3,
  createdAt: T0,
  createdByUserId: PERSON,
  detail: [
    '## Checkout slows down on large carts',
    '',
    'Carts with more than 50 lines take **8 seconds** to render. Steps:',
    '',
    '- Add 60 items to the cart',
    '- Open the checkout',
    '- Watch the spinner',
    '',
    `![profile](/api/attachments/${IMAGE_ID})`,
  ].join('\n'),
  dueDate: '2026-10-02T00:00:00.000Z',
  externalLink: mirrored
    ? {
        externalKey: 'ENG-142',
        externalUrl: 'https://linear.app/acme/issue/ENG-142',
        lastInboundAt: T0,
        provider: 'linear',
        remoteAssigneeDisplay: null,
        remoteAssigneeExternalId: null,
        remoteStateName: 'In Progress',
        sourceId: SOURCE,
        writeMode,
      }
    : null,
  fieldValues: {},
  id: TASK,
  iterationId: null,
  labels: labels.slice(0, 4).map(summary),
  organizationId: ORG,
  ownerName: null,
  ownerUserId: null,
  parentTaskId: null,
  type: taskTypeFixture.ticketType(scenario),
  priority: 'high',
  projectId: PROJECT,
  purpose: 'Large carts render slowly at checkout.',
  runId: null,
  status: 'in_progress',
  storyPoints: null,
  title: 'Speed up checkout for large carts',
  updatedAt: T0,
  viewerCanEdit: scenario !== 'viewer',
} as unknown as TaskRecord

const attachment = (
  id: string,
  filename: string,
  mime: string,
  extra: Partial<TaskAttachmentRecord> = {},
): TaskAttachmentRecord => ({
  commentId: null,
  createdAt: T0,
  downloadPath: `/api/attachments/${id}`,
  external: null,
  filename,
  hasThumbnail: false,
  height: null,
  id,
  inline: false,
  kind: mime.startsWith('image/') ? 'image' : 'file',
  mime,
  removed: null,
  sizeBytes: '48213',
  taskId: TASK,
  thumbnailPath: null,
  uploaderUserId: PERSON,
  width: null,
  ...extra,
})

let attachments: TaskAttachmentRecord[] = [
  attachment(IMAGE_ID, 'profile.png', 'image/png', {
    hasThumbnail: true, height: 180, inline: true, sizeBytes: '184320',
    thumbnailPath: `/api/attachments/${IMAGE_ID}/thumbnail`, width: 320,
  }),
  attachment(LINK_ID, 'Design spec', 'text/uri-list', {
    downloadPath: 'https://www.figma.com/file/abc/checkout',
    external: {
      externalUrl: 'https://www.figma.com/file/abc/checkout', provider: 'linear', sourceId: SOURCE,
      status: 'link', title: 'Checkout redesign — Figma',
    },
    sizeBytes: '0', uploaderUserId: null,
  }),
  attachment(FAILED_ID, 'trace.har', 'application/json', {
    downloadPath: 'https://uploads.linear.app/abc/trace.har',
    external: {
      externalUrl: 'https://uploads.linear.app/abc/trace.har', provider: 'linear', sourceId: SOURCE,
      status: 'failed', title: 'trace.har',
    },
    sizeBytes: '0', uploaderUserId: null,
  }),
]
if (!mirrored) attachments = [attachments[0]!, attachment(PDF_ID, 'requirements.pdf', 'application/pdf')]
applyOverflowFixture(task, attachments, params.get('overflow') === '1', params.get('unsafeIssue'))
// A file a colleague marked removed two hours ago, with a reason: still here,
// still downloadable, and not counted on the card.
attachments = [
  ...attachments,
  attachment(REMOVED_ID, 'checkout-v1.pdf', 'application/pdf', {
    createdAt: '2026-09-19T15:00:00.000Z',
    removed: {
      at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
      byAgentId: null,
      byUserId: COLLEAGUE as RemoverId,
      reason: 'Superseded by v2',
    },
    sizeBytes: '96256',
  }),
]

let comments = createFixtureComments({ taskId: TASK, sourceId: SOURCE, agentId: AGENT, userId: PERSON,
  at: T0, imageId: COMMENT_IMAGE_ID, scenario, mirrored, attachment })

// An agent's work on the ticket in the state `&work=` names (`ticket-work.ts`).
const delegatedFixture = params.get('delegated') === '1' ? applyDelegatedFixture(task, comments, PERSON) : null
const WORK_STATE = params.get('work')
const inactiveRule = inactiveAssignmentRule(WORK_STATE)
if (inactiveRule) {
  task.assigneeAgentId = AGENT
  task.assigneeName = 'Perf agent'
  task.assigneeUserId = null
}
// A board editor's Cancel takes the reminder away, as the route does.
let reminderCancelled = false
const ticketWorkFor = (state: string | null) => delegatedFixture?.work
  ?? ticketWorkForState(state, AGENT, { reminderCancelled })
const cardRecord = WORK_STATE && WORK_STATE !== 'skipped' && !inactiveRule
  ? ticketWorkFor(WORK_STATE).records[0]
  : undefined
const cardWork = delegatedFixture?.card ?? (cardRecord
  ? { agentId: AGENT, agentName: 'Perf agent', stateReason: cardRecord.stateReason, status: cardRecord.status, taskId: TASK }
  : null)

const calls: { body?: unknown; method: string; path: string }[] = []
Object.assign(window, { taskDialogCalls: calls })

const users = [
  { displayName: 'Ondřej Rafaj', email: 'ondrej@example.test', id: PERSON },
  { displayName: 'Jana Nováková', email: 'jana@example.test', id: COLLEAGUE },
]
const agents = [{
  id: AGENT, channelIds: [], lastActivityAt: T0, name: 'Perf agent', role: 'performance investigator',
  status: 'idle', systemManaged: false, visibility: 'team',
}]
const board = createFixtureBoard(BOARD, PROJECT, COLUMN_TODO, COLUMN_DOING)
const columnsFixture = createColumnsFixture(PROJECT, BOARD, board)
const otherBoard = {
  ...board, columns: [], id: OTHER_BOARD, isDefault: false, name: 'Research', position: 1,
}
const soloBoard = { ...board, id: SOLO_BOARD, name: 'Board', projectId: OTHER_PROJECT }
const projects = [
  { id: PROJECT, memberCount: 2, name: 'Checkout', organizationId: ORG },
  ...(scenario === 'ticket' ? [{ id: OTHER_PROJECT, memberCount: 1, name: 'Research lab', organizationId: ORG }] : []),
]

const checklistFixture = createChecklistFixture(TASK)
const evalsFixture = createEvalsFixture(TASK)
const documentsFixture = createTaskDocumentsFixture(TASK, calls, params.get('overflow') === '1',
  params.has('emptyDocs'), params.has('legacyTicketFolder'), task.title ?? 'Ticket documents')
const documentLinksFixture = createDocumentLinksFixture(TASK, params, documentsFixture.copied)
Object.assign(window, { taskDialogDocumentUploaded: documentsFixture.uploaded })
let commentPostFailed = false

const get = async (path: string) => {
  calls.push({ method: 'GET', path })
  const url = new URL(path, location.origin)
  const route = url.pathname
  if (params.get('fail') === route) throw new ApiClientError('Unavailable', 'INTERNAL', 500)
  if (documentLinksFixture.handles(route)) return documentLinksFixture.get(route)
  if (checklistFixture.handles(route)) return checklistFixture.get()
  if (evalsFixture.handles(route)) return evalsFixture.get()
  if (taskTypeFixture.handles(route)) return taskTypeFixture.get(route)
  if (route === '/api/v1/identity/users' || route === '/api/v1/tasks/assignees') return users
  if (route === '/api/v1/agents') return agents
  if (route === '/api/v1/messaging/personal-assistant') return null
  if (route === '/api/v1/tasks/projects') return projects
  if (route === `/api/v1/tasks/projects/${OTHER_PROJECT}/fields`) return []
  if (route === `/api/v1/tasks/projects/${OTHER_PROJECT}/boards`) return [soloBoard]
  if (route === `/api/v1/tasks/projects/${OTHER_PROJECT}/boards/${SOLO_BOARD}/labels`) return { labels: [] }
  if (route === `/api/v1/tasks/projects/${PROJECT}/fields`) return []
  if (route === `/api/v1/tasks/projects/${PROJECT}/boards`) return structuredClone([board, otherBoard])
  if (route === `/api/v1/tasks/projects/${PROJECT}/labels`) return { labels: [...labels, ...otherBoardLabels] }
  if (route === `/api/v1/tasks/projects/${PROJECT}/boards/${BOARD}/labels`) return { labels }
  if (route === `/api/v1/tasks/projects/${PROJECT}/boards/${OTHER_BOARD}/labels`) return { labels: otherBoardLabels }
  if (route === `/api/v1/tasks/projects/${PROJECT}/sources`) return []
  if (route === `/api/v1/tasks/projects/${PROJECT}/sources/${SOURCE}`) {
    return { connectionOwnerDisplayName: 'Ondřej Rafaj', id: SOURCE, provider: 'linear', writeMode }
  }
  if (route === `/api/v1/tasks/${TASK}/comments`) return { comments, nextCursor: null, total: comments.length }
  if (route === `/api/v1/tasks/${TASK}/attachments`) return { attachments }
  if (route === `/api/v1/knowledge/tasks/${TASK}/pages`) return documentsFixture.get()
  if (route === `/api/v1/tasks/${TASK}/work`) return ticketWorkFor(WORK_STATE)
  return []
}

const now = () => new Date().toISOString()
const mutate = (method: string) => async (path: string, body?: Record<string, unknown>) => {
  calls.push({ body, method, path })
  const route = new URL(path, location.origin).pathname
  if (method === 'POST' && route === `/api/v1/tasks/${TASK}/assign` && params.has('assignFailOnce')) {
    params.delete('assignFailOnce')
    throw new ApiClientError('Assignment unavailable', 'INTERNAL', 503)
  }
  if (method === 'POST' && documentsFixture.handlesMutation(route)) return documentsFixture.mutate(route, body)
  if (documentLinksFixture.handles(route)) return documentLinksFixture.mutate(method, route, body)
  if (checklistFixture.handles(route)) return checklistFixture.mutate(method, route, body)
  if (evalsFixture.handles(route)) return evalsFixture.mutate(method, route, body)
  if (taskTypeFixture.handles(route)) return taskTypeFixture.mutate(method, route, body)
  if (method === 'POST' && route === `/api/v1/tasks/projects/${PROJECT}/boards/${BOARD}/labels`) {
    const name = String(body?.name)
    const existing = labels.find((entry) => entry.name.toLowerCase() === name.toLowerCase())
    if (existing) {
      throw new ApiClientError('A label with this name exists', 'LABEL_NAME_TAKEN', 409, { label: existing })
    }
    const created: TaskLabelRecord = {
      boardId: BOARD, color: String(body?.color ?? '#6b7280'), createdAt: now(), external: false,
      id: `50000000-0000-4000-8000-0000000001${String(labels.length).padStart(2, '0')}`,
      name, projectId: PROJECT, source: null, taskCount: 0, updatedAt: now(),
    }
    labels = [...labels, created]
    return created
  }
  const labelMatch = new RegExp(`^/api/v1/tasks/projects/${PROJECT}/boards/${BOARD}/labels/([^/]+)$`).exec(route)
  if (labelMatch) {
    if (method === 'DELETE') {
      labels = labels.filter((entry) => entry.id !== labelMatch[1])
      return null
    }
    labels = labels.map((entry) => (entry.id === labelMatch[1] ? { ...entry, ...body, updatedAt: now() } : entry))
    return labels.find((entry) => entry.id === labelMatch[1])
  }
  if (columnsFixture.handles(route)) return columnsFixture.mutate(method, route, body)
  if (method === 'POST' && route === `/api/v1/tasks/${TASK}/comments`) {
    if (params.has('postFail') && !commentPostFailed) {
      commentPostFailed = true
      throw new ApiClientError('Could not post the comment', 'INTERNAL', 500)
    }
    const created = createFixtureComment(TASK, now(), 9, { kind: 'user', userId: PERSON }, String(body?.body), {
      createdAt: now(), viewerCanDelete: true, viewerCanEdit: true,
    })
    comments = [...comments, created]
    return created
  }
  const commentMatch = /^\/api\/v1\/tasks\/[^/]+\/comments\/([^/]+)$/.exec(route)
  if (commentMatch) {
    if (method === 'DELETE') {
      comments = comments.filter((entry) => entry.id !== commentMatch[1])
      return null
    }
    comments = comments.map((entry) =>
      entry.id === commentMatch[1] ? { ...entry, body: String(body?.body), editedAt: now() } : entry)
    return comments.find((entry) => entry.id === commentMatch[1])
  }
  if (method === 'POST' && route === `/api/v1/tasks/${TASK}/attachments`) {
    const ids = (body?.attachmentIds as string[] | undefined) ?? []
    attachments = [
      ...ids.map((id) => attachment(id, `upload-${id.slice(-4)}.txt`, 'text/plain', { createdAt: now() })),
      ...attachments,
    ]
    return { attachments }
  }
  const attachmentMatch = /^\/api\/v1\/tasks\/[^/]+\/attachments\/([^/]+)$/.exec(route)
  if (attachmentMatch && method === 'DELETE') {
    // A mark, not a delete: the row stays and answers who removed it and why.
    const target = attachments.find((entry) => entry.id === attachmentMatch[1])
    if (!target) throw new ApiClientError('Not found', 'NOT_FOUND', 404)
    if (target.removed) {
      throw new ApiClientError('That file is already marked as removed.', 'ATTACHMENT_ALREADY_REMOVED', 409)
    }
    const reason = typeof body?.reason === 'string' && body.reason.trim() ? body.reason.trim() : null
    const removed: TaskAttachmentRecord = {
      ...target,
      removed: { at: now(), byAgentId: null, byUserId: PERSON as RemoverId, reason },
    }
    attachments = attachments.map((entry) => (entry.id === target.id ? removed : entry))
    return removed
  }
  if (method === 'DELETE' && route === `/api/v1/tasks/${TASK}/work/reminders/${WORK_REMINDER}`) {
    if (reminderCancelled) throw new ApiClientError('This reminder already fired or was cancelled.', 'REMINDER_NOT_FOUND', 404)
    reminderCancelled = true
    return { cancelled: true }
  }
  if (route === `/api/v1/tasks/${TASK}` || route === '/api/v1/tasks') return { ...task, ...body }
  return { ok: true }
}

const client = {
  delete: mutate('DELETE'),
  get,
  getPage: async (path: string) => ({
    data: await get(path), meta: { hasMore: false, nextCursor: null, prevCursor: null },
  }),
  patch: mutate('PATCH'),
  post: mutate('POST'),
  put: mutate('PUT'),
} as unknown as ApiClient

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

const Scenario = () => {
  const { me } = useAuthSession()
  if (scenario === 'viewer-back' && !me) return null
  if (scenario === 'documents') return <AgentDocumentFixture />
  if (scenario === 'settings' || scenario === 'columns' || scenario === 'types') {
    return (
      <Routes>
        <Route element={<BoardSettingsPage />} path="/projects/:projectId/boards/:boardId/settings" />
      </Routes>
    )
  }
  if (inactiveRule && (scenario === 'card' || scenario === 'list')) {
    const columns = board.columns.map((column) => BoardColumnRecordSchema.parse(column))
    const placed = { ...task, columnId: COLUMN_DOING, position: 0 }
    const sibling = { ...placed, id: '20000000-0000-4000-8000-000000000099' as typeof TASK,
      title: 'Sibling without an assignment rule', position: 1 }
    const tasks = [placed, sibling]
    const ticketWork = {
      pickups: inactiveRule.status ? [{
        agentId: AGENT, agentName: 'Perf agent', columnId: COLUMN_TODO, inactive: true,
        status: inactiveRule.status, triggerId: inactiveRule.id, triggerName: 'Review checkout in To do',
      }] : [],
      cards: [], viewerCanCreateTriggers: true,
      inactiveAssignments: [{ taskId: TASK, rules: [inactiveRule] }],
    }
    return scenario === 'list'
      ? <BoardListView board={{ id: BOARD, columns }} epics={[]} filterKey={null} onOpenTask={() => {}}
          showArchived={false} tasks={tasks} ticketWork={ticketWork} />
      : <KanbanBoard boardId={BOARD} columns={columns} onMoveTask={async () => {}} onOpenTask={() => {}}
          projectNameById={{}} showProject={false} tasks={tasks} ticketWork={ticketWork} />
  }
  if (scenario === 'card') {
    // Three stored files, one removed: the server's count is of live files.
    const cardTask = {
      ...task,
      attachmentCount: 2,
      commentCount: 4,
      labels: labels.slice(0, 4).map(summary),
    } as TaskRecord
    return (
      <div className="p-6" style={{ width: 320 }}>
        <DndContext>
          <SortableContext items={[TASK]}>
            <KanbanCard
              onOpen={() => {}}
              projectName="Checkout"
              showProject={false}
              task={cardTask}
              work={cardWork as never}
            />
          </SortableContext>
        </DndContext>
      </div>
    )
  }
  if (scenario === 'ticket') {
    return (
      <TaskDialog
        onClose={() => {}}
        onCreated={(created) => Object.assign(window, { taskDialogCreated: created })}
        open
      />
    )
  }
  return (
    <TaskDialog
      boardId={BOARD}
      onClose={() => {}}
      open
      projectId={PROJECT}
      task={scenario === 'create' ? null : task}
      taskColumnId={scenario === 'create' ? null : COLUMN_DOING}
    />
  )
}

// The dialog's words come from the catalogues; without them every label is its
// key, and the runner finds nothing by the name a person reads. The product's
// default language, not the machine's: the runner reads British copy.
try {
  window.localStorage.setItem(LANGUAGE_STORAGE_KEY, 'en-GB')
} catch {
  // Without storage the machine's language decides, and British copy may not match.
}
await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <AuthSessionProvider>
      <ApiClientProvider client={client}>
        <AgentIdentityProvider>
          <TaskDialogRouter
            initialEntries={[scenario === 'settings' || scenario === 'columns' || scenario === 'types'
              ? `/projects/${PROJECT}/boards/${BOARD}/settings?tab=${scenario === 'types' ? 'types' : scenario === 'columns' ? 'columns' : 'labels'}`
              : `/projects/${PROJECT}/board`]}
          >
            {/* The shell's one Back registry, which every overlay registers with. */}
            <LocalBackProvider>
              <BackProbe />
              <div data-ready="true" style={{ background: 'var(--main)', minHeight: '100vh' }}>
                <DocumentLinksNavigation><Scenario /></DocumentLinksNavigation>
              </div>
            </LocalBackProvider>
          </TaskDialogRouter>
        </AgentIdentityProvider>
      </ApiClientProvider>
    </AuthSessionProvider>
  </QueryClientProvider>,
)
