import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router-dom'

import { CreateProjectDialog } from '../../src/components/shared/CreateProjectDialog'
import i18n, { initializeLocalization } from '../../src/i18n/i18n'
import { PhoneNavigationProvider } from '../../src/layouts/admin-shell/PhoneNavigationProvider'
import { PhoneNavigationViewport } from '../../src/layouts/admin-shell/PhoneNavigationViewport'
import { ProjectsSidebarNav } from '../../src/layouts/admin-shell/ProjectsSidebarNav'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { useNavigationLayout } from '../../src/navigation/mobile-shell'
import { BoardSettingsPage } from '../../src/pages/project/BoardSettingsPage'
import { ProjectView } from '../../src/pages/project/ProjectView'
import { AgentIdentityProvider } from '../../src/providers/AgentIdentityProvider'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { ToastProvider } from '../../src/providers/ToastProvider'
import '../../src/styles.css'
import * as data from './data'
import { documents, ensureDocuments, readDocuments } from './documents'

/**
 * The Projects area over invented demo data, for the public user docs'
 * screenshots (skills/product-docs/SKILL.md). The real sidebar, project page,
 * board, ticket dialog and board settings render over a stubbed API client;
 * `?path=` is the admin address to open (default the project Overview) and
 * `&create=1` opens the Create project dialog. Every GET the stub does not know
 * is logged as `[projects-docs] unknown GET`, so a screen that needs more data
 * says which.
 */

const params = new URLSearchParams(location.search)

const { BOARD, COL, PROJECT } = data
const qualityMode = params.get('quality') ?? 'healthy'
// ?kickoff=new offers the project's interview, ?kickoff=started has one open.
const kickoffMode = params.get('kickoff')
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString()
const qualityState = {
  projectId: PROJECT,
  isSoftwareProject: qualityMode !== 'non-software',
  hasSoftwareSignals: qualityMode !== 'non-software',
  hidden: qualityMode === 'non-software',
  enabled: false,
  canManage: true,
  kickoff: kickoffMode ? {
    agentId: data.agents[0]!.id, agentName: 'CTO', channelId: data.channels[0]!.id,
    needsBinding: false, needsJoin: false,
    started: kickoffMode === 'started' ? { channelId: data.channels[0]!.id, threadId: data.WRITE_MENU } : null,
  } : null,
  checks: [
    { id: 'project_brief', status: kickoffMode ? 'missing' : 'connected',
      detectedSources: kickoffMode ? [] : ['project-brief.md'], actionHref: `/projects/${PROJECT}/docs` },
    { id: 'bug_tracking', status: 'connected', detectedSources: ['Nessie Board'],
      actionHref: `/projects/${PROJECT}/settings?section=boards` },
    { id: 'crash_reporting', status: qualityMode === 'active' ? 'missing' : 'connected',
      detectedSources: qualityMode === 'active' ? [] : ['Sentry'], actionHref: '/admin/apps' },
    { id: 'server_monitoring', status: qualityMode === 'active' ? 'missing' : 'connected',
      detectedSources: qualityMode === 'active' ? [] : ['Grafana'], actionHref: '/admin/apps' },
    { id: 'analytics_demand', status: 'connected', detectedSources: ['Clients'], actionHref: '/admin/apps' },
    { id: 'live_verification', status: qualityMode === 'active' ? 'missing' : 'connected',
      detectedSources: qualityMode === 'active' ? [] : ['Live verification'],
      actionHref: `/projects/${PROJECT}/settings?section=verification` },
    { id: 'development_playbook', status: qualityMode === 'active' ? 'missing' : 'connected',
      detectedSources: qualityMode === 'active' ? [] : ['development.md'],
      actionHref: `/projects/${PROJECT}/docs` },
  ],
  missingCount: qualityMode === 'active' ? 4 : 0,
  needsAction: qualityMode === 'active'
    ? [
      { id: 'trigger:t1', kind: 'trigger_health', tone: 'stopped', title: 'Sentry crash triage',
        detail: 'identity_unverifiable', href: '/admin/automations#trigger-t1' },
      { id: 'waiting:w1', kind: 'waiting_machine', tone: 'attention', title: 'Fix billing webhook retries',
        href: `/projects/${PROJECT}/board?task=${data.WRITE_MENU}` },
      { id: 'approval:a1', kind: 'approval', tone: 'attention', title: 'Publish release v2.4',
        href: `/projects/${PROJECT}` },
      { id: 'stuck:k1', kind: 'stuck_ticket', reason: 'waiting_person', since: hoursAgo(5), tone: 'attention',
        title: 'Choose a payment provider', href: `/projects/${PROJECT}/board?task=${data.WRITE_MENU}` },
      { id: 'stuck:k2', kind: 'stuck_ticket', reason: 'merged', since: hoursAgo(50), tone: 'attention',
        title: 'Cache product images', href: `/projects/${PROJECT}/board?task=${data.WRITE_MENU}` },
    ]
    : [],
  engineeringPulse: qualityMode === 'active'
    ? [
      { id: 'session:s1', kind: 'coding_session', title: 'Implement checkout idempotency',
        state: 'working', model: 'claude-sonnet-4-6', href: `/projects/${PROJECT}/board?task=${data.WRITE_MENU}` },
      { id: 'verify:v1', kind: 'failed_verification', title: 'OAuth callback redirect check',
        href: `/projects/${PROJECT}/board?task=${data.WRITE_MENU}` },
    ]
    : [],
  pressure: qualityMode === 'active'
    ? [
      { id: 'sentry:c1', kind: 'sentry_crash', title: 'TypeError in invoice PDF generator',
        priority: 'urgent', href: `/projects/${PROJECT}/board?task=${data.WRITE_MENU}` },
      { id: 'customer:u1', kind: 'customer_ticket', title: 'Export CSV missing VAT column',
        priority: 'high', href: `/projects/${PROJECT}/board?task=${data.WRITE_MENU}` },
    ]
    : [],
  regressedCorrections: qualityMode === 'active'
    ? [
      { id: 'corr-1', rule: 'Run pnpm lint:component-partitions before pushing worker test files',
        recurrenceCount: 2, checkedCount: 3, cleanStreak: 0, lastNotes: 'Missed on last worker test PR',
        href: `/projects/${PROJECT}/docs` },
    ]
    : [],
}
const boardTasks = () => ({ epics: data.epics, tasks: data.tasks, truncated: false })
const taskDetail = (id: string) => {
  const found = data.tasks.find((task) => task.id === id)
  if (!found) return null
  const epic = data.epics.find((item) => item.id === found.parentTaskId)
  return {
    ...found, boardPlacement: { boardId: BOARD, columnId: found.columnId, position: found.position },
    parent: epic ? { id: epic.id, title: epic.title, type: epic.type, archivedAt: null } : null,
    progress: data.epics.find((item) => item.id === id)?.progress ?? null,
  }
}

const routes: [RegExp, (match: RegExpExecArray) => unknown][] = [
  [/^\/api\/v1\/tasks\/projects$/, () => structuredClone(data.projects)],
  [/^\/api\/v1\/tasks\/projects\/directory$/, () => data.projects.map((project) => ({ ...project, access: 'member',
    members: data.members.slice(0, project.memberCount) }))],
  [/^\/api\/v1\/tasks\/projects\/[^/]+\/members$/, () => data.members],
  [/^\/api\/v1\/tasks\/projects\/[^/]+\/boards$/, (m) => (m.input.includes(PROJECT) ? data.boards : [data.board()])],
  [/^\/api\/v1\/tasks\/projects\/[^/]+\/boards\/[^/]+\/tasks$/, () => boardTasks()],
  [/^\/api\/v1\/tasks\/projects\/[^/]+\/boards\/[^/]+\/types$/, () => ({ types: data.types })],
  [/^\/api\/v1\/tasks\/projects\/[^/]+\/boards\/[^/]+\/labels$/, () => ({ labels: data.labels })],
  [/^\/api\/v1\/tasks\/projects\/[^/]+\/labels$/, () => ({ labels: data.labels })],
  [/^\/api\/v1\/tasks\/projects\/[^/]+\/boards\/[^/]+\/ticket-work$/,
    () => ({ cards: [], pickups: [], viewerCanCreateTriggers: true })],
  [/^\/api\/v1\/tasks\/projects\/[^/]+\/boards\/[^/]+\/watchers$/, () => ({ watchers: [] })],
  [/^\/api\/v1\/tasks\/projects\/[^/]+\/fields$/, () => data.fields],
  [/^\/api\/v1\/tasks\/projects\/[^/]+\/sources$/, () => []],
  [/^\/api\/v1\/tasks\/projects\/[^/]+\/iterations$/, () => []],
  [/^\/api\/v1\/tasks\/assignees$/, () => data.users],
  [/^\/api\/v1\/identity\/users$/, () => data.users],
  [/^\/api\/v1\/agents$/, () => data.agents],
  [/^\/api\/v1\/messaging\/personal-assistant$/, () => null],
  [/^\/api\/v1\/messaging\/channels$/, () => data.channels],
  [/^\/api\/v1\/tasks\/([^/]+)$/, (m) => taskDetail(m[1]!)],
  [/^\/api\/v1\/tasks\/[^/]+\/comments$/, (m) => (m.input.includes(data.WRITE_MENU)
    ? { comments: data.comments, nextCursor: null, total: data.comments.length }
    : { comments: [], nextCursor: null, total: 0 })],
  [/^\/api\/v1\/tasks\/[^/]+\/attachments$/,
    (m) => ({ attachments: m.input.includes(data.WRITE_MENU) ? data.attachments : [] })],
  [/^\/api\/v1\/tasks\/[^/]+\/checklist$/, (m) => (m.input.includes(data.WRITE_MENU) ? data.checklist : null)],
  [/^\/api\/v1\/tasks\/[^/]+\/work$/, (m) => ({ taskId: m[0], records: [], history: [], skipped: [] })],
  [/^\/api\/v1\/tasks\/[^/]+\/children/, (m) => ({ tasks: data.tasks.filter((task) => m.input.includes(task.parentTaskId ?? '-')), nextCursor: null })],
  [/^\/api\/v1\/knowledge\/tasks\/[^/]+\/pages$/, () => []],
  [/^\/api\/v1\/knowledge\/tasks\/[^/]+\/links$/, () => []],
  [/^\/api\/v1\/tasks\/board-sources\/providers$/, () => [
    { apiKeyForm: null, methods: ['api_key'], provider: 'github' },
    { apiKeyForm: null, methods: ['oauth'], provider: 'linear' },
    { apiKeyForm: { createLabel: 'Atlassian API tokens', createUrl: 'https://id.atlassian.com/manage-profile/security/api-tokens',
      fields: [{ key: 'token', kind: 'secret', label: 'API token' }] }, methods: ['oauth', 'api_key'], provider: 'jira' },
    { apiKeyForm: null, methods: ['oauth'], provider: 'trello' },
  ]],
  [/^\/api\/v1\/tasks\/board-sources\/connections$/, () => []],
  [/^\/api\/v1\/tasks$/, () => data.tasks.filter((task) => task.status !== 'done')],
  [/^\/api\/v1\/knowledge\/recent-pages$/, () => data.recentPages],
  [/^\/api\/v1\/messaging\/alerts\/summary$/, () => ({
    assignedWork: { projects: { [PROJECT]: 2 } }, knowledge: { projects: {} } })],
  [/^\/api\/v1\/executors\/folder-sync$/, () => ({ computers: [] })],
  [/^\/api\/v1\/integrations\/dashboards/, () => []],
  [/^\/api\/v1\/integrations\/deeptest\/projects$/,
    () => ({ locked: false, people: [], projects: [], waiting: [] })],
  [/^\/api\/v1\/tasks\/projects\/[^/]+\/dashboards$/, () => []],
  [/^\/api\/v1\/tasks\/projects\/[^/]+\/quality-readiness$/, () => structuredClone(qualityState)],
]

const reads: string[] = []
const unknownReads: string[] = []
const get = async (path: string) => {
  reads.push(path)
  const documentRead = readDocuments(path)
  if (documentRead !== undefined) return documentRead
  const route = path.split('?')[0] ?? path
  for (const [pattern, answer] of routes) {
    const match = pattern.exec(route)
    if (match) return answer(Object.assign(match, { input: route }))
  }
  unknownReads.push(path)
  console.warn('[projects-docs] unknown GET', path)
  return []
}
const writes: { body: unknown; path: string }[] = []
const write = async (path: string, body?: unknown) => {
  writes.push({ body, path })
  if (/^\/api\/v1\/agents\/[^/]+\/conversations$/.test(path) && qualityState.kickoff) {
    const { channelId } = qualityState.kickoff
    qualityState.kickoff.started = { channelId, threadId: data.WRITE_MENU }
    return { conversation: { channel: { id: channelId }, id: data.WRITE_MENU }, message: null, reused: false }
  }
  if (/^\/api\/v1\/tasks\/projects\/[^/]+\/quality-readiness$/.test(path) && body && typeof body === 'object') {
    const patch = body as {
      hidden?: boolean
      enabled?: boolean
      dismissCheckId?: string
      restoreCheckId?: string
    }
    if (patch.hidden !== undefined) {
      qualityState.hidden = patch.hidden
      qualityState.isSoftwareProject = !patch.hidden && (qualityState.enabled || qualityState.hasSoftwareSignals)
    }
    if (patch.enabled !== undefined) {
      qualityState.enabled = patch.enabled
      if (patch.enabled) {
        qualityState.hidden = false
        qualityState.isSoftwareProject = true
      }
    }
    if (patch.dismissCheckId === 'project_brief') qualityState.kickoff = null
    if (patch.dismissCheckId) {
      for (const item of qualityState.checks) {
        if (item.id === patch.dismissCheckId && item.status === 'missing') item.status = 'dismissed'
      }
    }
    if (patch.restoreCheckId) {
      for (const item of qualityState.checks) {
        if (item.id === patch.restoreCheckId && item.status === 'dismissed') item.status = 'missing'
      }
    }
    qualityState.missingCount = qualityState.isSoftwareProject
      ? qualityState.checks.filter((item) => item.status === 'missing').length
      : 0
    return structuredClone(qualityState)
  }
  const corrMatch = /^\/api\/v1\/tasks\/projects\/[^/]+\/corrections\/([^/]+)$/.exec(path)
  if (corrMatch) {
    qualityState.regressedCorrections = qualityState.regressedCorrections.filter((item) => item.id !== corrMatch[1])
    return structuredClone(qualityState)
  }
  return { ok: true, ...(body as object | undefined) }
}
const client = {
  delete: write,
  get,
  getPage: async (path: string) => ({ data: await get(path), meta: { hasMore: false, total: 1 } }),
  patch: write,
  post: async (path: string, body: unknown) => {
    if (path !== ensureDocuments) return write(path, body)
    writes.push({ path, body })
    return documents
  },
  put: write,
} as unknown as ApiClient

activateTeamContent({ apiOrigin: location.origin, userId: data.ME, organizationId: data.ORG, teamId: data.ORG })
const session = {
  me: {
    context: { organizationId: data.ORG, projectId: PROJECT, teamId: data.ORG },
    user: { displayName: 'Maya Okafor', email: 'maya@tideline.example', id: data.ME, preferences: {},
      roleIds: ['member'], superAdmin: false },
  },
  sessionState: 'authenticated',
  token: 'projects-docs-fixture',
} as unknown as AuthSessionContextValue

const Surface = () => {
  const current = useLocation()
  const layout = useNavigationLayout()
  const settings = /\/boards\/[^/]+\/settings/.test(current.pathname)
  const sidebar = layout !== 'single' || params.get('sidebar') === '1'
  const content = params.get('sidebar') !== '1'
  return (
    <main className="flex h-screen bg-[var(--sb)]">
      {sidebar ? (
        <aside className={content ? 'h-full w-[280px] shrink-0' : 'h-full w-full'}>
          <ProjectsSidebarNav
            onToggleStar={() => undefined}
            pathname={current.pathname}
            starredCollapsed={false}
            starredProjectIds={new Set()}
            toggleStarredCollapsed={() => undefined}
          />
        </aside>
      ) : null}
      {content ? (
        <section className="relative flex h-full min-w-0 flex-1 flex-col bg-[var(--bg)]">
          <PhoneNavigationViewport layout={layout} pathname={current.pathname}>
            <div className="flex h-full min-h-0 flex-col">{settings ? <BoardSettingsPage /> : <ProjectView />}</div>
          </PhoneNavigationViewport>
        </section>
      ) : null}
      {params.get('create') === '1' ? <CreateProjectDialog onClose={() => undefined} open /> : null}
    </main>
  )
}

const element = (
  <LocalBackProvider>
    <PhoneNavigationProvider>
      <ToastProvider>
        <AgentIdentityProvider>
          <Surface />
        </AgentIdentityProvider>
      </ToastProvider>
    </PhoneNavigationProvider>
  </LocalBackProvider>
)
const router = createMemoryRouter([
  { path: '/projects/:projectId/boards/:boardId/settings', element },
  { path: '/projects/:projectId/*', element },
  { path: '*', element },
], { initialEntries: [params.get('path') ?? `/projects/${PROJECT}`] })
Object.assign(window, { projectsDocs: { COL, PROJECT, router, reads, unknownReads, writes } })

const queries = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } })
// Keep this tab's language and identity in memory. Its origin can also host a signed-in app.
void initializeLocalization().then(() => i18n.changeLanguage('en-GB')).then(() => {
  createRoot(document.getElementById('root')!).render(
    <QueryClientProvider client={queries}>
      <AuthSessionContext.Provider value={session}>
        <ApiClientProvider client={client}>
          <div data-ready="true">
            <RouterProvider router={router} />
          </div>
        </ApiClientProvider>
      </AuthSessionContext.Provider>
    </QueryClientProvider>,
  )
})
