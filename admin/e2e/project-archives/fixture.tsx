import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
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
import { AgentIdentityProvider } from '../../src/providers/AgentIdentityProvider'
import { PhoneNavigationViewport } from '../../src/layouts/admin-shell/PhoneNavigationViewport'
import { useNavigationLayout } from '../../src/navigation/mobile-shell'
import { KnowledgePageSummarySchema, StatWidgetSchema } from '@nessie/schemas'
import type { KnowledgePageRecord, KnowledgeSpaceRecord } from '../../src/facades/knowledge/hooks'
import '../../src/styles.css'

const projectId = '70000000-0000-4000-8000-000000000001'
const otherId = '70000000-0000-4000-8000-000000000002'
const projects = [
  { id: projectId, name: 'Website launch', avatarEmoji: '🌐', avatarAttachmentId: null, archivedAt: null as string | null },
  { id: otherId, name: 'Research', avatarEmoji: '🔍', avatarAttachmentId: null, archivedAt: null as string | null },
]
const params = new URLSearchParams(location.search)
if (params.has('archived')) projects[0]!.archivedAt = '2026-11-06T10:00:00Z'
const writes: string[] = []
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
const task = () => ({ id: taskId, organizationId: projectId, projectId, boardId, iterationId: null,
  storyPoints: null, fieldValues: {}, externalLink: null, agentId: null, parentTaskId: null, type: null,
  runId: null, status: 'inbox', priority: 'medium', dueDate: null, archivedAt: null,
  title: 'Check launch files', purpose: 'Keep the launch checklist available.', detail: 'All files are retained.',
  assigneeUserId: null, assigneeAgentId: null, assigneeName: null, ownerUserId: null, ownerName: null,
  createdByUserId: null, labels: [], commentCount: 0, attachmentCount: 0, viewerCanEdit: !projects[0]?.archivedAt,
  createdAt: '2026-11-06T10:00:00Z', updatedAt: '2026-11-06T10:00:00Z', columnId, position: 0,
  boardPlacement: { boardId, columnId, position: 0 },
})
const dashboard = { id: dashboardId, projectId, title: 'Launch metrics', description: null, widgets: [],
  layout: { lg: [], md: [], sm: [] }, presentation: { attributions: [], filters: [], insights: [], style: 'standard' },
  revision: 1, createdBy: 'fixture-user', createdByType: 'user', updatedAt: '2026-11-06T10:00:00Z' }
const definition = StatWidgetSchema.parse({ schemaVersion: 1, kind: 'stat', sourceId, binding: { value: 'value' },
  presentation: { title: 'Launch total' } })
const version = { id: '74000000-0000-4000-8000-000000000001', pageId, versionNumber: 1,
  body: '# Launch checklist\n\nAll launch files are still available.', bodyRef: null, attachmentId: null,
  sourceContentHash: null, authorType: 'user' as const, authorId: 'fixture-user',
  changeComment: null, createdAt: '2026-11-06T10:00:00Z' }
const page = { id: pageId, spaceId, organizationId: projectId, projectId, title: 'Launch checklist',
  visibility: 'project', sensitivityTier: 'normal', taskId: null, createdBy: 'fixture-user', deletedAt: null,
  revision: 0, childPageIds: [], kind: 'document', parentPageId: null, status: 'draft', labels: [],
  metadata: null, summary: null, position: 0, latestVersion: version, publishedVersion: null,
  publishedVersionId: null, createdAt: '2026-11-06T10:00:00Z', updatedAt: '2026-11-06T10:00:00Z',
  sourceRef: 'fixture:page', visibilityReason: 'Project readers', policyChainTrace: [],
} satisfies KnowledgePageRecord
const space = () => ({ id: spaceId, name: 'Project Documents', projectId, metadata: { projectDocuments: true },
  canWrite: !projects[0]?.archivedAt, canManageAccess: false, memberAgentIds: [], memberUserIds: [],
  ownerAgentId: null, visibility: 'project',
}) as unknown as KnowledgeSpaceRecord
let refuse = new URLSearchParams(location.search).has('refuse')
const get = async (path: string) => {
  const route = path.split('?')[0]
  if (route === '/api/v1/tasks/projects') return structuredClone(projects)
  if (route === `/api/v1/tasks/projects/${projectId}/boards`) return [board]
  if (route === `/api/v1/tasks/projects/${projectId}/boards/${boardId}/tasks`) return { tasks: [task()], truncated: false, epics: [] }
  if (route === `/api/v1/tasks/${taskId}`) return task()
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
  post: async (path: string) => {
    if (path === '/api/v1/messaging/alerts/clear') return { count: 0 }
    if (path === `/api/v1/knowledge/projects/${projectId}/documents`) return space()
    writes.push(path)
    if (refuse) { refuse = false; throw new Error('Fixture archive refusal') }
    const project = projects.find((item) => path.includes(item.id))
    if (!project) throw new Error('Unexpected fixture write')
    project.archivedAt = path.endsWith('/archive') ? new Date().toISOString() : null
    return structuredClone(project)
  },
} as unknown as ApiClient
Object.assign(window, { __projectArchivesFixture: { writes, projects, refuseNext: () => { refuse = true } } })
activateTeamContent({ apiOrigin: location.origin, userId: 'fixture-user', organizationId: projectId, teamId: projectId })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
const session = { token: 'isolated-project-archives', me: null } as AuthSessionContextValue
const Surface = () => {
  const current = useLocation()
  const layout = useNavigationLayout()
  const documents = current.pathname.includes('/docs')
  const work = current.pathname.includes('/board')
  const metrics = current.pathname.includes(`/dashboards/${dashboardId}`)
  const content = documents || work || metrics
  return <main className="flex h-screen bg-[var(--sb)]">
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
  : params.get('view') === 'dashboard' ? `/projects/${projectId}/dashboards/${dashboardId}` : '/projects'] })
void initializeLocalization().then(() => createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queries}><AuthSessionContext.Provider value={session}>
    <ApiClientProvider client={client}><RouterProvider router={router} /></ApiClientProvider>
  </AuthSessionContext.Provider></QueryClientProvider>,
))
