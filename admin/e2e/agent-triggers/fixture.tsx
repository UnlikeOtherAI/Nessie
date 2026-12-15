import { MANUAL_RECEIPT_ID, manualReceiptGet, ManualReceiptSource } from './manual-receipts'
import { TriggersPage } from '../../src/pages/TriggersPage'
import { sentryGet, SentryEditScenario } from './sentry-fixture'
import { researchGet, researchPost } from './board-research'
import { EmailReceivedScenario, EmailDoorwayFixture, emailTriggerGet, emailTriggerPost, emailTriggerPut } from './email-received'
import { LogHistoryScenario, logHistoryGet, logHistoryPage } from './log-histories'
import { PA_DM, personalAssistant, personalAssistantConversation, SavedScheduleEditScenario } from './personal-assistant-fixture'
import { addPrivateHomeScenario } from './private-home'
import { PERSONAL_TRIGGER, personalPermissionGet, personalPermissionPost } from './personal-permission'
import { visibilityDelete, visibilityGet, visibilityIssueSecret, visibilityPut } from './visibility'
import { usePagedList } from '../../src/facades/pagination/usePagedList'
import type { WorkflowRunRecord } from '../../src/lib/api-client'
import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'

import { BoardProjectManager } from '../../src/pages/project/settings/BoardProjectManager'
import { AgentTriggerPanel } from '../../src/components/features/agents/AgentTriggerPanel'
import { BoardEpicsProvider } from '../../src/components/features/projects/kanban/board-epics'
import { KanbanBoard } from '../../src/components/features/projects/kanban/KanbanBoard'
import type { BoardColumnView } from '../../src/components/features/projects/kanban/kanban-config'
import { TicketWorkChip } from '../../src/components/features/ticket-work/TicketWorkChip'
import { TriggerDetailFixture as TriggerDetail } from './TriggerDetailFixture'
import { TriggerEditorDialog } from '../../src/components/features/triggers/TriggerEditorDialog'
import { WorkflowInstallationDetail } from '../../src/components/features/workflows/WorkflowInstallationDetail'
import { initializeLocalization } from '../../src/i18n/i18n'
import type { AgentRecord, AgentTriggerRecord, ChannelRecord } from '../../src/lib/api-client'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { DocsScenario, DocumentDetailScenario, documentGet, refuseDocumentCreate, spaces } from './documents'
import { InternalEventDetailScenario, internalEventGet, refuseFinanceCreate, registerFinanceFixture } from './internal-events'
import { machineAccessGet, machineAccessPost } from './machine-access'
import { refuseCommentCreate, socialCommentGet } from './social-comments'
import { installTriggerPageSession, TriggerPageScenario } from './trigger-page'
import { AgentIdentityProvider } from '../../src/providers/AgentIdentityProvider'
import { AuthSessionProvider } from '../../src/providers/AuthSessionProvider'
import '../../src/styles.css'

/**
 * Actual trigger editor, list, detail and in-context doorways over a stubbed
 * transport. Every write is recorded in window.__agentTriggersFixture.
 * Scenario modules own document, social, internal-event, email, private-home
 * and history cases; this entry wires their transport into the shared surfaces.
 * The runner checks creation, edit, field refusals, ownership, public project
 * reach, source provenance and the two-width layouts. Email contracts and
 * source-specific proofs are documented in docs/standards/email-triggers.md.
 */

const params = new URLSearchParams(location.search)
const scenario = params.get('scenario') ?? 'create'
const manualReceipts = scenario.startsWith('receipt-')
const ORG = '60000000-0000-4000-8000-000000000010'
const AGENT_ID = '60000000-0000-4000-8000-000000000001'
const REVIEWER_ID = '60000000-0000-4000-8000-000000000004'
const CHANNEL_ID = '60000000-0000-4000-8000-000000000002'
const LEADS_ID = '60000000-0000-4000-8000-000000000005'
const PROJECT = '60000000-0000-4000-8000-000000000011'
const BOARD = '60000000-0000-4000-8000-000000000012'
const BACKLOG = '60000000-0000-4000-8000-000000000013'
const DOING = '60000000-0000-4000-8000-000000000014'
const REVIEW = '60000000-0000-4000-8000-000000000015'
const DONE = '60000000-0000-4000-8000-000000000016'
const REVIEW_TRIGGER = '60000000-0000-4000-8000-000000000020'
const TICKET_TRIGGER = '60000000-0000-4000-8000-000000000021'
const T0 = '2026-09-23T09:00:00.000Z'

try {
  // Fresh browser contexts isolate these journeys; preserve display choices across reloads.
  if (!scenario.startsWith('log-') && params.get('history') !== 'long') {
    window.localStorage.clear()
    window.sessionStorage.clear()
  }
} catch {
  // A draft left by a previous run would change what the dialog shows.
}
if (scenario === 'research' || scenario === 'personal-permission' || scenario === 'page' || scenario === 'agent' || scenario.startsWith('pa')
  || scenario === 'visibility'
  || scenario.startsWith('email-') || scenario.startsWith('log-') || manualReceipts) {
  installTriggerPageSession(params.get('viewer') ?? 'owner')
}

const agents = [
  {
    agentKind: 'shared', channelIds: [LEADS_ID, CHANNEL_ID], id: AGENT_ID, name: 'CTO', role: 'Engineering lead',
    status: 'idle', systemManaged: false, visibility: 'team',
  },
  {
    agentKind: 'shared', channelIds: [CHANNEL_ID], id: REVIEWER_ID, name: 'Reviewer', role: 'Code reviewer',
    status: 'idle', systemManaged: false, visibility: 'team',
  },
] as unknown as AgentRecord[]

if (scenario === 'research') agents.forEach(agent => { agent.ownerUserId = '60000000-0000-4000-8000-000000000630' })

const room = (id: string, label: string, visibility: 'public' | 'protected') => ({
  defaultThreadId: `${id.slice(0, -2)}99`, id, label, name: label, organizationId: ORG, projectId: PROJECT,
  projectName: scenario.startsWith('issue-triage') ? 'Kelpie' : 'Nessie',
  scope: 'project', teamId: ORG, teamName: 'Engineering', type: 'standard', visibility,
})
// The Personal Assistant (`pa`): one row for the organisation, left out of
// `/api/v1/agents` exactly as the server leaves it out, and read instead from the
// viewer's own `/api/v1/messaging/personal-assistant`, bound only to their own PA conversation.
const paConversation = personalAssistantConversation(ORG)
const channels = [
  room(LEADS_ID, 'leads', 'protected'),
  room(CHANNEL_ID, 'engineering', 'public'),
  ...(scenario === 'pa' ? [paConversation] : []),
] as unknown as ChannelRecord[]

if (params.get('private') === '1') addPrivateHomeScenario(agents, channels, ORG)
if (scenario === 'personal-permission') {
  Object.assign(agents[0]!, { visibility: 'private', provider: 'executor/chatgpt',
    ownerUserId: '60000000-0000-4000-8000-000000000620' })
}

const columns: BoardColumnView[] = [
  { category: 'todo', id: BACKLOG, name: 'Backlog', systemNameKey: null },
  { category: 'in_progress', id: DOING, name: 'In progress', systemNameKey: null },
  { category: 'review', id: REVIEW, name: 'Review', systemNameKey: null },
  { category: 'done', id: DONE, name: 'Done', systemNameKey: null },
]
const board = {
  columns: columns.map((column, position) => ({ ...column, boardId: BOARD, position, stateBindings: [] })),
  filter: { sources: 'all' }, iconEmoji: null, id: BOARD, isDefault: true, name: 'Engineering', systemNameKey: null, position: 0,
  projectId: PROJECT,
}

const task = (n: number, title: string, columnId: string, extra: Record<string, unknown> = {}) => ({
  agentId: null, archivedAt: null, assigneeAgentId: null, assigneeName: null, assigneeUserId: null,
  attachmentCount: 0, boardId: BOARD, columnId, commentCount: 0, createdAt: T0, createdByUserId: null, detail: null,
  dueDate: null, externalLink: null, fieldValues: {}, id: `60000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`,
  iterationId: null, labels: [], organizationId: ORG, ownerName: null, ownerUserId: null, parentTaskId: null,
  position: n, priority: 'medium', projectId: PROJECT, purpose: null, runId: null, status: 'in_progress',
  storyPoints: null, title, type: null, updatedAt: T0, viewerCanEdit: true, ...extra,
})
// What each ticket is on the board: its mark leads the card and the line. The
// last is untyped, and draws none.
const typeOf = (n: number, name: string, icon: string, color: string, role = 'standard') => ({
  color, icon, id: `60000000-0000-4000-8000-0000000004${String(n).padStart(2, '0')}`, name, role,
  systemNameKey: name.toLowerCase(),
})
const tasks = [
  task(1, 'Fix login redirect', DOING, { assigneeAgentId: AGENT_ID, assigneeName: 'CTO', commentCount: 2, type: typeOf(1, 'Bug', 'bug', '#ef4444') }),
  // One of the epic's tickets: its card names the epic.
  task(2, 'Refactor billing', DOING, {
    assigneeAgentId: AGENT_ID, assigneeName: 'CTO', parentTaskId: '60000000-0000-4000-8000-000000000103',
    type: typeOf(2, 'Feature', 'feature', '#22c55e'),
  }),
  task(3, 'Tidy the settings page', REVIEW, { status: 'review', type: typeOf(3, 'Epic', 'epic', '#8b5cf6', 'epic') }),
  task(4, 'Write the release notes', BACKLOG, { status: 'inbox' }),
]
// The board read's epics: the epic's card counts its tickets, a child's card names it.
const EPIC = tasks[2]!
const boardEpics = [{
  archivedAt: null, columnId: REVIEW, id: EPIC.id, progress: { done: 0, total: 1 }, status: EPIC.status,
  title: EPIC.title, type: EPIC.type,
}] as never[]
// Moved into the Reviewer's start-work column, the epic started nothing, and its chip says why.
const epicWork = {
  history: [], records: [], viewerCanEditBoard: true,
  lastSkip: { agentName: 'Reviewer', at: T0, reason: 'epic_ticket', reentry: false, triggerId: REVIEW_TRIGGER },
}
const ticketWork = {
  cards: [
    { agentId: AGENT_ID, agentName: 'CTO', stateReason: null, status: 'active', taskId: tasks[0]!.id },
    { agentId: AGENT_ID, agentName: 'CTO', stateReason: 'limit_wakes', status: 'failed', taskId: tasks[1]!.id },
  ],
  pickups: [{ agentId: REVIEWER_ID, agentName: 'Reviewer', columnId: REVIEW, triggerId: REVIEW_TRIGGER }],
  viewerCanCreateTriggers: true,
}

const ticketTrigger = {
  agentId: AGENT_ID, config: {
    boardId: BOARD, endOn: [{ category: 'todo' }, { category: 'done' }],
    follow: { includeSourceEvents: false, kinds: ['comment', 'description', 'moved', 'thread_message', 'document'] },
    instructions: { general: 'Triage every ticket and comment a plan.' }, limits: { startsPerDay: 20, wakesPerTicket: 30 },
    pickup: { assignOnPickup: true, columnIds: [DOING] }, quietWakeMinutes: 30,
  },
  createdAt: T0, description: 'Picks up what people move into In progress.', enabled: true, id: TICKET_TRIGGER,
  lastFiredAt: T0, name: 'Start work from In progress', status: 'active', targetChannelId: CHANNEL_ID,
  type: 'ticket_changed', updatedAt: T0,
} as unknown as AgentTriggerRecord
const NAMES_NO_EVENT = new Set(['reminder', 'quiet', 'session', 'machine_back_online'])
const delivery = (n: number, source: string, status: string, payload: Record<string, unknown>) => ({
  createdAt: `2026-09-23T1${n}:00:00.000Z`, id: `60000000-0000-4000-8000-0000000002${n}0`,
  // A reminder names its reminder, a session its session, a quiet wake and a machine back
  // nothing; every other event its TaskEvent.
  payload: {
    taskId: tasks[0]!.id,
    ...(NAMES_NO_EVENT.has(String(payload.eventType)) || payload.kind === 'standing_policy_refused'
      ? {}
      : { taskEventId: `60000000-0000-4000-8000-0000000003${n}0` }),
    ...payload,
  },
  source, status, triggerId: TICKET_TRIGGER,
  ...(status === 'skipped' ? { errorMessage: String(payload.skipReason ?? 'Ran without a machine.') } : {}),
})
const history = [
  // T5: a close the agent made itself, which woke nobody.
  delivery(9, 'session', 'skipped', {
    eventType: 'session', originKind: 'system', outcome: 'skipped', skipReason: 'no_longer_applies',
    session: { sessionId: '60000000-0000-4000-8000-000000000710', status: 'closed', turn: 4 },
    workId: '60000000-0000-4000-8000-000000000400',
  }),
  // T5: the ticket's machine came back online, and its coding session ended a turn.
  delivery(8, 'machine', 'delivered', {
    eventType: 'machine_back_online', originKind: 'system', outcome: 'follow', wakeReason: 'machine_back_online',
    workId: '60000000-0000-4000-8000-000000000400',
  }),
  delivery(7, 'session', 'delivered', {
    eventType: 'session', originKind: 'system', outcome: 'follow', wakeReason: 'session_turn_ended',
    session: { sessionId: '60000000-0000-4000-8000-000000000710', status: 'waiting_for_input', turn: 3 },
    workId: '60000000-0000-4000-8000-000000000400',
  }),
  // T4: a run the standing-policy binder bound no machine to.
  delivery(6, 'binding', 'skipped', {
    kind: 'standing_policy_refused', reason: 'machine_unavailable', runId: '60000000-0000-4000-8000-000000000700',
    workId: '60000000-0000-4000-8000-000000000400',
  }),
  // T3: the agent's own reminder, and the platform's quiet wake.
  delivery(5, 'quiet', 'delivered', {
    eventType: 'quiet', originKind: 'system', outcome: 'follow', wakeReason: 'quiet', followedWakeAt: T0,
    workId: '60000000-0000-4000-8000-000000000400',
  }),
  delivery(4, 'reminder', 'delivered', {
    eventType: 'reminder', originKind: 'system', outcome: 'follow', wakeReason: 'reminder',
    reminderId: '60000000-0000-4000-8000-000000000500', workId: '60000000-0000-4000-8000-000000000400',
  }),
  delivery(3, 'follow', 'delivered', {
    eventType: 'comment_added', originKind: 'session', outcome: 'follow', wakeReason: 'ticket_commented',
    workId: '60000000-0000-4000-8000-000000000400',
  }),
  delivery(2, 'pickup', 'skipped', {
    eventType: 'column_entered', originKind: 'agent', outcome: 'skipped', skipReason: 'agent_origin',
  }),
  delivery(1, 'pickup', 'delivered', {
    eventType: 'column_entered', originKind: 'session', outcome: 'pickup', wakeReason: 'pickup',
    workId: '60000000-0000-4000-8000-000000000400',
  }),
]

type Posted = { body: unknown; path: string }
// `reads`: every Finder read of document triggers, so the runner can count one per folder.
const fixture = { location: undefined as string | undefined, posted: [] as Posted[], reads: [] as string[] }
;(window as unknown as { __agentTriggersFixture: typeof fixture }).__agentTriggersFixture = fixture

const PICKUP_REFUSAL = 'column "Review" is already a start-work column of the enabled trigger "Review pass" of '
  + `Reviewer (triggerId=${REVIEW_TRIGGER}), and two agents would start on the same ticket. `
  + 'Disable that trigger, or pick another column'

const get = async (path: string) => {
  const url = new URL(path, location.origin)
  const route = url.pathname
  if (manualReceipts) {
    const receipt = manualReceiptGet(url, params.get('receipt-viewer') ?? 'initiator')
    if (receipt !== undefined) return receipt
  }
  const research = scenario === 'research' ? researchGet(url, ticketTrigger) : undefined
  if (research !== undefined) return research
  const personal = personalPermissionGet(route)
  if (personal !== undefined) return personal
  const visibility = visibilityGet(url)
  if (visibility !== undefined) return visibility
  const email = emailTriggerGet(url, params, AGENT_ID)
  if (email !== undefined) return email
  if (scenario.startsWith('log-')) {
    const log = logHistoryGet(url)
    if (log !== undefined) return log
  }
  const access = machineAccessGet(url)
  if (access !== undefined) return access
  const documents = documentGet(url, fixture, AGENT_ID)
  if (documents !== undefined) return documents
  const internalEvent = internalEventGet(url)
  if (internalEvent !== undefined) return internalEvent
  const comments = socialCommentGet(url)
  if (comments !== undefined) return comments
  if (scenario.startsWith('sentry') && sentryGet(url, EPIC) !== undefined) return sentryGet(url, EPIC)
  if (route === '/api/v1/tasks/projects' && (params.get('private') === '1' || scenario.startsWith('sentry'))) return [{ id: PROJECT, name: 'Dev' }]
  if (scenario.startsWith('issue-triage')) {
    if (route === '/api/v1/tasks/projects') return [{ id: PROJECT, name: 'Kelpie' }]
    if (route === `/api/v1/tasks/projects/${PROJECT}/sources`) return params.get('empty') === '1' ? [] : [{
      id: '60000000-0000-4000-8000-000000000091', projectId: PROJECT, boardId: BOARD,
      name: 'UnlikeOtherAI/kelpie', provider: 'github', writeMode: 'read_write', healthState: 'active',
      container: { kind: 'repository', owner: 'UnlikeOtherAI', repo: 'kelpie' },
    }]
    if (route === `/api/v1/tasks/projects/${PROJECT}/sources/60000000-0000-4000-8000-000000000091`) return {
      id: '60000000-0000-4000-8000-000000000091', name: 'UnlikeOtherAI/kelpie', projectId: PROJECT,
    }
  }
  if (route === '/api/v1/agents') return agents
  if (route === '/api/v1/messaging/personal-assistant' && scenario === 'pa') {
    return { agent: personalAssistant, channel: paConversation, thread: null }
  }
  if (route === '/api/v1/messaging/channels') return channels
  if (route === `/api/v1/tasks/projects/${PROJECT}/boards`) return [board]
  if (route === `/api/v1/tasks/projects/${PROJECT}/boards/${BOARD}/types`) return { types: [typeOf(1, 'Bug', 'bug', '#ef4444'), typeOf(3, 'Epic', 'epic', '#8b5cf6', 'epic')] }
  if (route === `/api/v1/tasks/projects/${PROJECT}/fields`) return []
  if (route === `/api/v1/tasks/${EPIC.id}/work`) return epicWork
  if (route === `/api/v1/workflows/triggers/${TICKET_TRIGGER}/history`) return history
  // The trigger's page: an owner reads the list, its author the one trigger.
  if (route === '/api/v1/workflows/triggers') return [ticketTrigger]
  if (route === `/api/v1/workflows/triggers/${TICKET_TRIGGER}`) return params.get('history') === 'long'
    ? { ...ticketTrigger, type: 'event', name: 'Business Gmail arrivals', description: 'Notify me about business mail.',
      config: { events: ['comms.email.received'] } } : ticketTrigger
  return []
}

/**
 * A save of the ticket trigger: recorded, and answered as the server answers
 * an edit of a pinned field while its machine access is live — paused, and
 * said beside the trigger.
 */
const put = async (path: string, body: unknown) => {
  fixture.posted.push({ body, path })
  const visibility = visibilityPut(path, body)
  if (visibility !== undefined) return visibility
  const email = emailTriggerPut(path, body)
  if (email !== undefined) return email
  if (path !== `/api/v1/workflows/triggers/${TICKET_TRIGGER}`) return { ok: true }
  return {
    ...ticketTrigger,
  }
}

const client = {
  delete: async (path: string) => {
    visibilityDelete(path)
    return { ok: true }
  },
  get,
  getPage: async (path: string) => {
    fixture.reads.push(path)
    if (scenario.startsWith('log-') || params.get('history') === 'long') {
      const rows = Array.from({ length: 63 }, (_, index) => ({ ...history[index % history.length]!,
        id: `delivery-${index}`, errorMessage: null, payload: {}, status: 'delivered', source: 'event',
        createdAt: new Date(Date.UTC(2026, 9, 13, 9, 0, index)).toISOString() }))
      const log = logHistoryPage(new URL(path, location.origin), rows)
      if (log !== undefined) return log
    }
    const data = await get(path)
    return { data, meta: { hasMore: false, total: Array.isArray(data) ? data.length : undefined } }
  },
  patch: async () => ({ ok: true }),
  post: async (path: string, body: { type: AgentTriggerRecord['type'] } & Record<string, unknown>) => {
    const personal = personalPermissionPost(path, body, fixture.posted)
    if (personal !== undefined) return personal
    if (path === `/api/v1/knowledge/projects/${PROJECT}/documents`) return spaces[0]
    if (path === `/api/v1/messaging/projects/${PROJECT}/boards/${BOARD}/project-manager`) {
      fixture.posted.push({ body, path })
      return { agentId: AGENT_ID, channel: channels[0], threadId: TICKET_TRIGGER }
    }
    const email = emailTriggerPost(path, body, params, fixture.posted)
    if (email !== undefined) return email
    // Historical machine access responses.
    const access = machineAccessPost(path, body, fixture.posted)
    if (access !== undefined) return access
    const issued = visibilityIssueSecret(path)
    if (issued !== undefined) return issued
    if (scenario === 'research') return researchPost(path, body, params, fixture, ticketTrigger)
    // Only a trigger create is the runner's business; the docs tab's own writes are not.
    if (!path.endsWith('/triggers')) return { ok: true }
    fixture.posted.push({ body, path })
    refuseDocumentCreate(body as never)
    refuseFinanceCreate(body as never)
    refuseCommentCreate(body as never)
    const pickup = (body.config as { pickup?: { columns?: { id: string }[] } } | undefined)?.pickup
    // What `resolveTicketChangedTrigger` answers for the one-pickup-per-column rule.
    const index = pickup?.columns?.findIndex((column) => column.id === REVIEW) ?? -1
    if (body.type === 'ticket_changed' && index >= 0) {
      const refusal = { path: `pickup.columns[${index}]`, reason: PICKUP_REFUSAL, triggerId: REVIEW_TRIGGER }
      throw new ApiClientError(`${refusal.path}: ${refusal.reason}`, 'TRIGGER_CONFIG_REFUSED', 400, { refusals: [refusal] })
    }
    return {
      ...body, agentId: AGENT_ID, config: body.config ?? {}, createdAt: new Date().toISOString(),
      enabled: body.enabled ?? true, id: '60000000-0000-4000-8000-000000000003', status: 'active',
      updatedAt: new Date().toISOString(),
    } as AgentTriggerRecord
  },
  put,
} as unknown as ApiClient

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

const BoardScenario = () => {
  return (
    <div className="h-screen p-4">
      <BoardEpicsProvider epics={boardEpics}>
      <KanbanBoard
        columns={columns}
        onMoveTask={() => {}}
        onOpenTask={() => {}}
        projectNameById={{ [PROJECT]: 'Nessie' }}
        showProject={false}
        tasks={tasks as never}
        ticketWork={ticketWork as never}
        view={params.get('view') === 'lines' ? 'lines' : 'cards'}
      />
      </BoardEpicsProvider>
      {/* `&chip=epic`: the epic's own work chip, as its dialog shows it. */}
      {params.get('chip') === 'epic' ? (
        <div className="mt-4 max-w-md" data-epic-work-chip>
          <TicketWorkChip taskId={EPIC.id} />
        </div>
      ) : null}

    </div>
  )
}

// `workflow`: the editor opens on a workflow target, which can hold neither agent-only type.
const installation = {
  active: true, channelId: null, createdAt: T0, id: '60000000-0000-4000-8000-000000000040', status: 'active',
  updatedAt: T0, workflowTemplateId: 'tpl', workflowTemplateVersion: 1,
}
const workflowInstallations = scenario.startsWith('workflow') ? [installation] as never[] : []
const workflowTemplates = scenario.startsWith('workflow') ? [{ id: 'tpl', name: 'Nightly digest' }] as never[] : []

const WorkflowScenario = () => {
  const runsList = usePagedList<WorkflowRunRecord>({ preferenceKey: 'workflow-runs',
    path: `/api/v1/workflows/workflow-installations/${installation.id}/runs`,
    paramPrefix: 'runs-', queryKey: ['fixture-workflow-runs', installation.id] })
  return <div className="p-6"><WorkflowInstallationDetail canManageTriggers runsList={runsList}
    installation={workflowInstallations[0]!} onSelectRun={() => {}}
    template={workflowTemplates[0]} templates={workflowTemplates} /></div>
}

const Scenario = () => {
  const [open, setOpen] = useState(true)
  if (scenario.startsWith('email-')) return <EmailReceivedScenario scenario={scenario} agents={agents} channels={channels} paChannel={paConversation} />
  if (scenario === 'sentry-edit') return <SentryEditScenario agents={agents} channels={channels} />
  if (scenario === 'pa-edit') return <SavedScheduleEditScenario channel={paConversation} />
  if (scenario === 'log-memory' || scenario === 'log-dashboard') return <LogHistoryScenario
    kind={scenario === 'log-memory' ? 'memory' : 'dashboard'} />
  if (scenario === 'board') return <BoardScenario />
  if (scenario === 'project-manager') return <div className="p-6">
    <BoardProjectManager projectId={PROJECT} boardId={BOARD} />
  </div>
  if (scenario === 'agent' || scenario === 'research' || scenario === 'visibility') {
    return (
      <div className="p-6">
        <AgentTriggerPanel agent={agents[0]!} channelId={params.get('channel') ?? undefined} />
      </div>
    )
  }
  if (scenario === 'pa') {
    return (
      <div className="p-6">
        <AgentTriggerPanel agent={personalAssistant} channelId={PA_DM}
          threadId={paConversation.defaultThreadId ?? undefined} />
      </div>
    )
  }
  if (scenario === 'workflow-page') return <WorkflowScenario />
  if (scenario === 'docs') return <DocsScenario state={fixture} />
  if (scenario === 'document-detail') return <DocumentDetailScenario agents={agents} channels={channels} />
  if (scenario === 'event-detail') return <InternalEventDetailScenario agents={agents} channels={channels} />
  if (scenario === 'issue-triage-detail') return <InternalEventDetailScenario agents={agents} channels={channels} which="triage" />
  if (scenario === 'event-detail-limited') {
    return <InternalEventDetailScenario agents={agents} channels={channels} which="supplier" />
  }
  if (scenario === 'detail') {
    return (
      <div className="p-6">
        <TriggerDetail
          registry={{
            agentsById: new Map(agents.map((agent) => [agent.id, agent])),
            channelsById: new Map(channels.map((channel) => [channel.id, channel])),
            workflowInstallationsById: new Map(),
            workflowTemplatesById: new Map(),
          }}
          trigger={ticketTrigger}
        />
      </div>
    )
  }
  return (
    <TriggerEditorDialog
      agents={agents}
      channels={channels}
      onClose={() => setOpen(false)}
      onSaved={() => {}}
      open={open}
      workflowInstallations={workflowInstallations}
      workflowTemplates={workflowTemplates}
    />
  )
}

const framed = (body: ReactNode) => (
  // The shell's one Back registry, which the dialog registers with.
  <LocalBackProvider>
    <div data-ready="true" style={{ background: 'var(--main)', minHeight: '100vh' }}>{body}</div>
  </LocalBackProvider>
)

// A data router, because the docs tab's upload guard blocks navigation (`useBlocker`).
const router = createMemoryRouter([
  // The trigger's own page reads its id from the route, as the admin's router gives it.
  ...(manualReceipts || ['page', 'personal-permission', 'visibility'].includes(scenario)
    ? [{ element: framed(<TriggerPageScenario />), path: '/admin/automations/triggers/:triggerId' }] : []),
  { element: framed(manualReceipts ? <ManualReceiptSource kind="project-manager" />
    : <p>Project Manager conversation</p>), path: '/channels/:channelId' },
  ...(manualReceipts ? [
    { element: framed(<TriggersPage />), path: '/admin/automations' },
    { element: framed(<ManualReceiptSource kind="workflow" />), path: '/receipt-workflow' },
  ] : []),
  ...(scenario.startsWith('email-') ? ['/admin/agents/:agentId', '/comms/accounts/:endpointId',
    '/admin/automations/triggers/:triggerId', '/admin/email-addresses/:accountId'].map(path => ({
    element: framed(<EmailDoorwayFixture />), path })) : []),
  { element: framed(<Scenario />), path: '*' },
], {
  // `&view=list` opens the docs tab in the Finder's list view.
  initialEntries: [scenario === 'receipt-detail' ? `/admin/automations/triggers/${MANUAL_RECEIPT_ID}`
    : scenario === 'receipt-project-manager' ? `/channels/${CHANNEL_ID}`
    : scenario === 'receipt-workflow' ? '/receipt-workflow'
    : scenario === 'docs'
    ? `/projects/${PROJECT}/docs${params.get('view') ? `?view=${params.get('view')}` : ''}`
    : scenario === 'page' ? `/admin/automations/triggers/${TICKET_TRIGGER}`
      : scenario === 'personal-permission' ? `/admin/automations/triggers/${PERSONAL_TRIGGER}`
        : '/admin/automations?tab=triggers'],
})

await initializeLocalization()
// The finance example is registered as a feature would register it, after the
// catalogues its words join are loaded.
if (scenario === 'event' || scenario === 'event-detail' || scenario === 'event-detail-limited') {
  registerFinanceFixture({ supplier: scenario === 'event-detail-limited' })
}
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <AuthSessionProvider>
      <ApiClientProvider client={client}>
        <AgentIdentityProvider>
          <RouterProvider router={router} />
        </AgentIdentityProvider>
      </ApiClientProvider>
    </AuthSessionProvider>
  </QueryClientProvider>,
)
