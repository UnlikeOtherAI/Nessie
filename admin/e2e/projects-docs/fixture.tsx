import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router-dom'

import { CreateProjectDialog } from '../../src/components/shared/CreateProjectDialog'
import { initializeLocalization, LANGUAGE_STORAGE_KEY } from '../../src/i18n/i18n'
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
try {
  window.localStorage.clear()
  window.localStorage.setItem(LANGUAGE_STORAGE_KEY, 'en-GB')
  window.localStorage.setItem('nessie.admin.token', 'projects-docs-fixture')
} catch {
  // Without storage the page still renders; only preferences are lost.
}

const { BOARD, COL, PROJECT } = data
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
  [/^\/api\/projects$/, () => structuredClone(data.projects)],
  [/^\/api\/projects\/directory$/, () => data.projects.map((project) => ({ ...project, access: 'member',
    members: data.members.slice(0, project.memberCount) }))],
  [/^\/api\/projects\/[^/]+\/members$/, () => data.members],
  [/^\/api\/projects\/[^/]+\/boards$/, (m) => (m.input.includes(PROJECT) ? data.boards : [data.board()])],
  [/^\/api\/projects\/[^/]+\/boards\/[^/]+\/tasks$/, () => boardTasks()],
  [/^\/api\/projects\/[^/]+\/boards\/[^/]+\/types$/, () => ({ types: data.types })],
  [/^\/api\/projects\/[^/]+\/boards\/[^/]+\/labels$/, () => ({ labels: data.labels })],
  [/^\/api\/projects\/[^/]+\/labels$/, () => ({ labels: data.labels })],
  [/^\/api\/projects\/[^/]+\/boards\/[^/]+\/ticket-work$/,
    () => ({ cards: [], pickups: [], viewerCanCreateTriggers: true })],
  [/^\/api\/projects\/[^/]+\/boards\/[^/]+\/watchers$/, () => ({ watchers: [] })],
  [/^\/api\/projects\/[^/]+\/fields$/, () => data.fields],
  [/^\/api\/projects\/[^/]+\/sources$/, () => []],
  [/^\/api\/projects\/[^/]+\/iterations$/, () => []],
  [/^\/api\/tasks\/assignees$/, () => data.users],
  [/^\/api\/users$/, () => data.users],
  [/^\/api\/agents$/, () => data.agents],
  [/^\/api\/personal-assistant$/, () => null],
  [/^\/api\/channels$/, () => data.channels],
  [/^\/api\/tasks\/([^/]+)$/, (m) => taskDetail(m[1]!)],
  [/^\/api\/tasks\/[^/]+\/comments$/, (m) => (m.input.includes(data.WRITE_MENU)
    ? { comments: data.comments, nextCursor: null, total: data.comments.length }
    : { comments: [], nextCursor: null, total: 0 })],
  [/^\/api\/tasks\/[^/]+\/attachments$/,
    (m) => ({ attachments: m.input.includes(data.WRITE_MENU) ? data.attachments : [] })],
  [/^\/api\/tasks\/[^/]+\/checklist$/, (m) => (m.input.includes(data.WRITE_MENU) ? data.checklist : null)],
  [/^\/api\/tasks\/[^/]+\/work$/, (m) => ({ taskId: m[0], records: [], history: [], skipped: [] })],
  [/^\/api\/tasks\/[^/]+\/children/, (m) => ({ tasks: data.tasks.filter((task) => m.input.includes(task.parentTaskId ?? '-')), nextCursor: null })],
  [/^\/api\/knowledge-base\/tasks\/[^/]+\/pages$/, () => []],
  [/^\/api\/knowledge-base\/tasks\/[^/]+\/links$/, () => []],
  [/^\/api\/board-sources\/providers$/, () => [
    { apiKeyForm: null, methods: ['api_key'], provider: 'github' },
    { apiKeyForm: null, methods: ['oauth'], provider: 'linear' },
    { apiKeyForm: { createLabel: 'Atlassian API tokens', createUrl: 'https://id.atlassian.com/manage-profile/security/api-tokens',
      fields: [{ key: 'token', kind: 'secret', label: 'API token' }] }, methods: ['oauth', 'api_key'], provider: 'jira' },
    { apiKeyForm: null, methods: ['oauth'], provider: 'trello' },
  ]],
  [/^\/api\/board-sources\/connections$/, () => []],
  [/^\/api\/tasks$/, () => data.tasks.filter((task) => task.status !== 'done')],
  [/^\/api\/knowledge-base\/recent-pages$/, () => data.recentPages],
  [/^\/api\/alerts\/summary$/, () => ({ assignedWork: { projects: { [PROJECT]: 2 } }, knowledge: { projects: {} } })],
  [/^\/api\/knowledge-base\/spaces$/, () => []],
  [/^\/api\/dashboards/, () => []],
  [/^\/api\/projects\/[^/]+\/dashboards$/, () => []],
]

const get = async (path: string) => {
  const route = path.split('?')[0] ?? path
  for (const [pattern, answer] of routes) {
    const match = pattern.exec(route)
    if (match) return answer(Object.assign(match, { input: route }))
  }
  console.warn('[projects-docs] unknown GET', path)
  return []
}
const write = async (_path: string, body?: unknown) => ({ ok: true, ...(body as object | undefined) })
const client = {
  delete: write,
  get,
  getPage: async (path: string) => ({ data: await get(path), meta: { hasMore: false, total: 1 } }),
  patch: write,
  post: write,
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
Object.assign(window, { projectsDocs: { COL, PROJECT } })

const queries = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } })
void initializeLocalization().then(() => createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queries}>
    <AuthSessionContext.Provider value={session}>
      <ApiClientProvider client={client}>
        <div data-ready="true">
          <RouterProvider router={router} />
        </div>
      </ApiClientProvider>
    </AuthSessionContext.Provider>
  </QueryClientProvider>,
))
