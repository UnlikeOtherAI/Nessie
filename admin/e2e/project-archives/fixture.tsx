import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router-dom'
import { ProjectsSidebarNav } from '../../src/layouts/admin-shell/ProjectsSidebarNav'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { PhoneNavigationProvider } from '../../src/layouts/admin-shell/PhoneNavigationProvider'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { initializeLocalization } from '../../src/i18n/i18n'
import { ProjectDocsTab } from '../../src/pages/project/ProjectDocsTab'
import { ProjectView } from '../../src/pages/project/ProjectView'
import { ProjectDashboardPage } from '../../src/pages/project/ProjectDashboardPage'
import { projectKeys } from '../../src/facades/projects/keys'
import { AgentIdentityProvider } from '../../src/providers/AgentIdentityProvider'
import { PhoneNavigationViewport } from '../../src/layouts/admin-shell/PhoneNavigationViewport'
import { useNavigationLayout } from '../../src/navigation/mobile-shell'
import {
  DeepTestProjectsResponseSchema, KnowledgePageSummarySchema, KnowledgeSpaceResponseSchema, MeResponseSchema,
  ProjectRecordSchema, StatWidgetSchema, TaskChecklistRecordSchema, TaskDependenciesRecordSchema,
  TeamDirectoryRecordSchema, TicketActivityPageSchema,
} from '@nessie/schemas'
import type { KnowledgePageRecord } from '../../src/facades/knowledge/hooks'
import '../../src/styles.css'

const projectId = '70000000-0000-4000-8000-000000000001'
const otherId = '70000000-0000-4000-8000-000000000002'
const params = new URLSearchParams(location.search)
const organizationId = '71000000-0000-4000-8000-000000000001'
const teamId = '71000000-0000-4000-8000-000000000002'
const userId = '71000000-0000-4000-8000-000000000003'
const createdAt = '2026-11-06T10:00:00Z'
const me = MeResponseSchema.parse({
  auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' },
  context: { bootstrapMode: false, channelId: null, organizationId, projectId, teamId },
  session: { issuedAt: createdAt, sessionId: '71000000-0000-4000-8000-000000000004' },
  user: { displayName: 'QA Reader', email: 'reader@example.test', id: userId, roleIds: ['member'] },
})
const team = TeamDirectoryRecordSchema.parse({
  id: teamId, projectId, projectIds: [projectId, otherId], name: 'QA team', memberCount: 2,
  createdAt, externallyManaged: false, callProvider: 'jitsi',
  callProviderAvailability: { google_meet: false, jitsi: true, microsoft_teams: false },
})
const project = (id: string, name: string, avatarEmoji: string, viewerCanManageArchive: boolean, archivedAt: string | null) =>
  ProjectRecordSchema.parse({ id, name, avatarEmoji, avatarAttachmentId: null, archivedAt, createdAt, organizationId,
    teamId, visibility: 'public', memberCount: 1, viewerCanManageArchive, viewerCanWrite: viewerCanManageArchive && !archivedAt })
const projects = [
  project(projectId, 'Website launch', '🌐', !params.has('reader'), params.has('archived') ? createdAt : null),
  project(otherId, 'Research', '🔍', false, null),
]
if (params.get('view') === 'settings') projects[0]!.abbreviation = 'WEB'
const projectEdits: unknown[] = []
const writes: string[] = []
const creates: unknown[] = []
let releaseCreate: (() => void) | undefined
const newProjectId = '70000000-0000-4000-8000-000000000003'
const newBoardId = '75000000-0000-4000-8000-000000000002'
let failedRefreshes = 0
const spaceId = '72000000-0000-4000-8000-000000000001'
const pageId = '73000000-0000-4000-8000-000000000001'
const boardId = '75000000-0000-4000-8000-000000000001'
const columnId = '76000000-0000-4000-8000-000000000001'
const taskId = '77000000-0000-4000-8000-000000000001'
const dashboardId = '78000000-0000-4000-8000-000000000001'
const widgetId = '79000000-0000-4000-8000-000000000001'
const sourceId = '79000000-0000-4000-8000-000000000002'
const board = { id: boardId, projectId, name: 'Launch board', systemNameKey: null, iconEmoji: null,
  isDefault: true, position: 0, style: 'kanban', filter: { sources: 'all' },
  columns: [{ id: columnId, boardId, name: 'To do', iconEmoji: null, systemNameKey: null,
    category: 'todo', position: 0, stateBindings: [] }] }
const boards = [board]
const task = () => ({ id: taskId, organizationId, projectId, boardId, iterationId: null,
  storyPoints: null, fieldValues: {}, externalLink: null, agentId: null, parentTaskId: null, type: null,
  runId: null, status: 'inbox', priority: 'medium', dueDate: null, archivedAt: null,
  title: 'Check launch files', purpose: 'Keep the launch checklist available.', detail: 'All files are retained.',
  assigneeUserId: null, assigneeAgentId: null, assigneeName: null, ownerUserId: null, ownerName: null,
  createdByUserId: null, labels: [], commentCount: 0, attachmentCount: 0, viewerCanEdit: projects[0]?.viewerCanWrite,
  createdAt: '2026-11-06T10:00:00Z', updatedAt: '2026-11-06T10:00:00Z', columnId, position: 0,
  boardPlacement: { boardId, columnId, position: 0 },
})
const dashboard = { id: dashboardId, projectId, title: 'Launch metrics', description: null, widgets: [],
  layout: { lg: [], md: [], sm: [] }, presentation: { attributions: [], filters: [], insights: [], style: 'standard' },
  revision: 1, createdBy: userId, createdByType: 'user', updatedAt: '2026-11-06T10:00:00Z' }
const definition = StatWidgetSchema.parse({ schemaVersion: 1, kind: 'stat', sourceId, binding: { value: 'value' },
  presentation: { title: 'Launch total' } })
const version = { id: '74000000-0000-4000-8000-000000000001', pageId, versionNumber: 1,
  body: '# Launch checklist\n\nAll launch files are still available.', bodyRef: null, attachmentId: null,
  sourceContentHash: null, authorType: 'user' as const, authorId: userId,
  changeComment: null, createdAt: '2026-11-06T10:00:00Z' }
const page = { id: pageId, spaceId, organizationId, projectId, title: 'Launch checklist',
  visibility: 'project', sensitivityTier: 'normal', taskId: null, createdBy: userId, deletedAt: null,
  revision: 0, childPageIds: [], kind: 'document', parentPageId: null, status: 'draft', labels: [],
  metadata: null, summary: null, position: 0, latestVersion: version, publishedVersion: null,
  publishedVersionId: null, createdAt: '2026-11-06T10:00:00Z', updatedAt: '2026-11-06T10:00:00Z',
  sourceRef: 'fixture:page', visibilityReason: 'Project readers', policyChainTrace: [],
} satisfies KnowledgePageRecord
const space = () => KnowledgeSpaceResponseSchema.parse({
  id: spaceId, name: 'Project Documents', projectId, organizationId, teamId, metadata: { projectDocuments: true },
  canWrite: projects[0]?.viewerCanWrite, canManageAccess: false, memberAgentIds: [], memberUserIds: [],
  ownerAgentId: null, visibility: 'project', writeRestricted: false, description: null, sensitivityTier: 'normal',
  createdAt, updatedAt: createdAt, createdBy: userId, deletedAt: null,
  sourceRef: `knowledge:${spaceId}`, visibilityReason: 'Project readers', policyChainTrace: [],
})
let refuse = params.has('refuse')
let boardReads = 0
const get = async (path: string) => {
  const route = path.split('?')[0]
  if (route === '/api/v1/tasks/projects') {
    if (writes.length && params.get('directory') === 'unavailable') {
      failedRefreshes++
      throw new ApiClientError('Project list unavailable', 'UNAVAILABLE', 503)
    }
    return structuredClone(projects)
  }
  if (route === '/api/v1/identity/teams') return [team]
  if (route === `/api/v1/tasks/projects/${projectId}`) return { access: 'full', project: structuredClone(projects[0]) }
  if (route === `/api/v1/tasks/projects/${projectId}/quality-readiness`) return { checks: [], isSoftwareProject: false }
  if (route === `/api/v1/tasks/projects/${newProjectId}`) {
    return { access: 'full', project: projects.find((row) => row.id === newProjectId) }
  }
  if (route === `/api/v1/tasks/projects/${projectId}/members`) return params.has('reader') ? [] : [{
    userId, displayName: me.user.displayName, email: me.user.email, role: 'member', guest: false,
  }]
  if (route === '/api/v1/identity/organizations/current') return null
  if (route === '/api/v1/integrations/deeptest/projects') return DeepTestProjectsResponseSchema.parse({
    locked: false, projects: [], waiting: [], people: [],
  })
  if (route === `/api/v1/tasks/projects/${projectId}/boards`) {
    boardReads++
    if (params.get('boards') === 'empty') return []
    if (params.get('boards') === 'retry' && boardReads === 1) {
      throw new ApiClientError('Board list unavailable', 'UNAVAILABLE', 503)
    }
    return structuredClone(boards)
  }
  if (route === `/api/v1/tasks/projects/${projectId}/boards/${newBoardId}/tasks`) return { tasks: [], truncated: false, epics: [] }
  if (route === `/api/v1/tasks/projects/${projectId}/boards/${boardId}/tasks`) return { tasks: [task()], truncated: false, epics: [] }
  if (route === `/api/v1/tasks/${taskId}`) return task()
  if (route === `/api/v1/tasks/${taskId}/dependencies`) {
    return TaskDependenciesRecordSchema.parse({ taskId, dependencies: [], blocking: [] })
  }
  if (route === `/api/v1/tasks/${taskId}/checklist`) {
    return TaskChecklistRecordSchema.parse({
      id: '77000000-0000-4000-8000-000000000002', taskId, title: 'Launch review',
      steps: [{ id: '77000000-0000-4000-8000-000000000003', key: 'files', title: 'Verify launch files',
        instructions: '', completedAt: createdAt, result: 'All files present' }],
    })
  }
  if (route === `/api/v1/tasks/${taskId}/activity`) {
    return TicketActivityPageSchema.parse({
      entries: [], more: false, next: null, end: 'history', retention: { kind: 'with_thing' },
    })
  }
  if (route === `/api/v1/tasks/${taskId}/live-verification`) return null
  if (route === `/api/v1/tasks/${taskId}/work`) return { taskId, records: [], history: [], skipped: [] }
  if (route === `/api/v1/tasks/${taskId}/comments`) return { comments: [], total: 0, nextCursor: null }
  if (route === `/api/v1/integrations/dashboards/${dashboardId}`) return { ...dashboard, widgets: params.has('populated')
    ? [{ id: widgetId, dashboardId, sourceId, kind: 'stat', schemaVersion: 1, spec: definition, lockedAt: null }] : [] }
  if (route === `/api/v1/integrations/dashboard-widgets/${widgetId}/data`) return { widgetId, dashboardId, projectId,
    kind: 'stat', schemaVersion: 1, state: 'fresh', definition, fetchedAt: '2026-11-06T10:00:00Z',
    dataset: { schemaVersion: 1, fetchedAt: '2026-11-06T10:00:00Z',
      columns: [{ key: 'value', label: 'Value', type: 'number', nullable: false }], rows: [{ value: 10 }] } }
  if (route === `/api/v1/tasks/projects/${projectId}/dashboards`) return [dashboard]
  if (route?.endsWith('/ticket-work')) return { cards: [], columns: [], delegatedCards: [] }
  if (route === '/api/v1/messaging/alerts/summary') return { assignedWork: { projects: {} }, knowledge: { projects: {} } }
  if (route === '/api/v1/knowledge/spaces') return [space()]
  if (route === `/api/v1/knowledge/spaces/${spaceId}`) return space()
  if (route === `/api/v1/knowledge/spaces/${spaceId}/pages`) return [page]
  if (route === `/api/v1/knowledge/spaces/${spaceId}/page-summaries`) {
    return [KnowledgePageSummarySchema.parse({ ...page, latestVersion: { ...version, body: null } })]
  }
  if (route === `/api/v1/knowledge/pages/${pageId}`) return page
  if (route?.endsWith('/document-triggers')) return { reviews: [], canCreate: false }
  return []
}
const client = {
  get,
  getPage: async (path: string) => ({ data: await get(path), meta: { total: 1, hasMore: false } }),
  patch: async (path: string, body: unknown) => {
    writes.push(path)
    const target = projects[0]
    if (params.get('view') !== 'settings' || path !== `/api/v1/tasks/projects/${projectId}` || !target?.viewerCanWrite) {
      throw new Error('Unexpected project edit')
    }
    projectEdits.push(structuredClone(body))
    const failures = params.get('edits') === 'twice' ? 2 : params.get('edits') === 'once' ? 1 : 0
    if (projectEdits.length <= failures) throw new ApiClientError('Temporary refusal', 'UNAVAILABLE', 503)
    Object.assign(target, body)
    return structuredClone(target)
  },
  post: async (path: string, body: { name: string; visibility?: 'protected' | 'public' }) => {
    if (path === '/api/v1/messaging/alerts/clear') return { count: 0 }
    if (path === `/api/v1/knowledge/projects/${projectId}/documents`) return space()
    writes.push(path)
    if (params.has('create') && (path === '/api/v1/tasks/projects' || path === `/api/v1/tasks/projects/${projectId}/boards`)) {
      creates.push(structuredClone(body))
      if (creates.length === 1) {
        if (params.has('hold')) await new Promise<void>((resolve) => { releaseCreate = resolve })
        throw new ApiClientError('Creation unavailable', 'UNAVAILABLE', 503)
      }
      if (path === '/api/v1/tasks/projects') {
        const created = { ...project(newProjectId, body.name, '📂', true, null), visibility: body.visibility ?? 'public' }
        projects.push(created)
        return created
      }
      const created = { ...board, id: newBoardId, name: body.name, isDefault: false, position: 1,
        columns: board.columns.map((column) => ({ ...column, boardId: newBoardId, id: '76000000-0000-4000-8000-000000000002' })) }
      boards.push(created)
      return created
    }
    if (refuse) { refuse = false; throw new Error('Fixture archive refusal') }
    const target = projects.find(({ id }) => path === `/api/v1/tasks/projects/${id}/archive`
      || path === `/api/v1/tasks/projects/${id}/restore`)
    if (!target?.viewerCanManageArchive) throw new Error('Unexpected fixture write')
    target.archivedAt = path.endsWith('/archive') ? new Date().toISOString() : null
    target.viewerCanWrite = !target.archivedAt
    return structuredClone(target)
  },
} as unknown as ApiClient
Object.assign(window, { __projectArchivesFixture: {
  writes, projects, refuseNext: () => { refuse = true }, get failedRefreshes() { return failedRefreshes },
  get boardReads() { return boardReads },
  creates, projectEdits, releaseCreate: () => releaseCreate?.(),
} })
activateTeamContent({ apiOrigin: location.origin, userId, organizationId, teamId })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
if (params.get('boards') === 'retry') {
  // The sidebar subscribes after the board. Leave the first failure visible
  // until a person explicitly retries it, even when the tab regains focus.
  queries.setQueryDefaults(projectKeys.boards(projectId), {
    retryOnMount: false, refetchOnWindowFocus: false, staleTime: Infinity,
  })
}
const session = { token: 'isolated-project-archives', me, sessionState: 'authenticated' } as AuthSessionContextValue
const Surface = () => {
  const current = useLocation()
  const layout = useNavigationLayout()
  const documents = current.pathname.includes('/docs')
  const work = current.pathname.includes('/board') || current.pathname.endsWith('/settings')
  const metrics = current.pathname.includes(`/dashboards/${dashboardId}`)
  const content = documents || work || metrics
  return <main className="flex h-screen bg-[var(--sb)]" data-path={current.pathname} data-search={current.search}>
    {!content || layout !== 'single' ? <aside className="h-full w-[280px] shrink-0">
      <ProjectsSidebarNav onToggleStar={() => undefined}
      pathname={current.pathname} starredCollapsed={false} starredProjectIds={new Set()}
      toggleStarredCollapsed={() => undefined} /></aside> : null}
    {content ? <section className="relative flex h-full min-w-0 flex-1 flex-col bg-[var(--bg)]">
      <PhoneNavigationViewport layout={layout} pathname={current.pathname}>
        <div className="flex h-full min-h-0 flex-col">{documents ? <ProjectDocsTab projectId={projectId} />
          : metrics ? <ProjectDashboardPage /> : <ProjectView />}</div>
      </PhoneNavigationViewport>
    </section> : null}
  </main>
}
const element = <LocalBackProvider><PhoneNavigationProvider><ToastProvider><AgentIdentityProvider>
  <Surface />
</AgentIdentityProvider></ToastProvider></PhoneNavigationProvider></LocalBackProvider>
const router = createMemoryRouter([
  { path: '/projects/:projectId/dashboards/:dashboardId/*', element },
  { path: '/projects/:projectId/*', element }, { path: '*', element },
], { initialEntries: [params.get('view') === 'board' ? `/projects/${projectId}/board`
  : params.get('view') === 'settings' ? `/projects/${projectId}/settings`
  : params.get('view') === 'dashboard' ? `/projects/${projectId}/dashboards/${dashboardId}` : '/projects'] })
void initializeLocalization().then(() => createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queries}><AuthSessionContext.Provider value={session}>
    <ApiClientProvider client={client}><RouterProvider router={router} /></ApiClientProvider>
  </AuthSessionContext.Provider></QueryClientProvider>,
))
