import { activateTeamContent } from '../../src/lib/team-content-context'
import { ApiClientProvider } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { TaskSetCreatePage } from '../../src/pages/TaskSetCreatePage'
import { TaskSetDetailPage } from '../../src/pages/TaskSetDetailPage'
import { TaskSetsPage } from '../../src/pages/TaskSetsPage'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { BATCH_JOBS_PATH, taskSetCreatePath, taskSetPath } from '../../src/navigation/task-sets'
import { client, ids } from './transport'
import { loadEnglishCatalogues } from '../support/english-catalogues'
import '../../src/styles.css'

await loadEnglishCatalogues()

const scenario = new URLSearchParams(location.search).get('scenario') ?? 'create'
const entry = scenario === 'create' ? '/admin/automations/batch-jobs/new'
  : scenario === 'source' ? taskSetCreatePath({ pageId: ids.page, versionId: ids.version, format: 'xlsx' })
    : scenario === 'list' ? '/admin/automations?tab=batch-jobs' : taskSetPath(ids.set)
activateTeamContent({ apiOrigin: location.origin, organizationId: 'fixture-org', teamId: 'fixture-team', userId: 'fixture-owner' })
const query = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
const router = createMemoryRouter([
  { element: <TaskSetsPage />, path: '/admin/automations' },
  { element: <TaskSetCreatePage />, path: '/admin/automations/batch-jobs/new' },
  { element: <TaskSetDetailPage />, path: '/admin/automations/batch-jobs/:taskSetId' },
], { initialEntries: [BATCH_JOBS_PATH, entry] })
Object.assign(window, { taskSetRouter: router })

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={query}>
    <ApiClientProvider client={client}>
      <LocalBackProvider>
        <main className="h-dvh bg-[var(--bg)] text-[color:var(--tx)]">
          <RouterProvider router={router} />
        </main>
      </LocalBackProvider>
    </ApiClientProvider>
  </QueryClientProvider>,
)
