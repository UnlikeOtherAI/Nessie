import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { initializeLocalization } from '../../src/i18n/i18n'
import { ComputerDetailContent } from '../../src/pages/ComputerDetailPage'
import { ProjectComputersSection } from '../../src/pages/project/settings/ProjectComputersSection'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import '../../src/styles.css'

const client = createApiClient({ baseUrl: '', token: 'executor-detail-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const root = document.querySelector('#root')
const projectView = new URLSearchParams(window.location.search).has('project')
// The project's Computers section names the reader's team, which it reads from the signed-in session.
const session = {
  me: {
    auth: { providerType: 'local-bootstrap' },
    context: { organizationId: '22222222-2222-4222-8222-222222222222', teamId: '77777777-7777-4777-8777-777777777777' },
    memberships: [],
    user: { id: '11111111-1111-4111-8111-111111111111', roleIds: ['member'] },
  },
  token: 'executor-detail-fixture',
} as never
if (!(root instanceof HTMLElement)) throw new Error('Executor detail fixture root is missing.')
void initializeLocalization().then(() => createRoot(root).render(
  <AuthSessionContext.Provider value={session}><QueryClientProvider client={queries}>
    <ApiClientProvider client={client}>
      <MemoryRouter initialEntries={[projectView ? '/project-executors' : '/admin/computers/33333333-3333-4333-8333-333333333333']}>
        <LocalBackProvider><main className="h-screen bg-[color:var(--main)] text-[color:var(--tx)]">
          <Routes>
            <Route path="/admin/computers/:executorId" element={<ComputerDetailContent
              teamId="77777777-7777-4777-8777-777777777777" teamName="Product"
              viewerUserId="11111111-1111-4111-8111-111111111111" />} />
            <Route path="/project-executors" element={<ProjectComputersSection projectId="11111111-1111-4111-8111-111111111111" />} />
          </Routes>
        </main></LocalBackProvider>
      </MemoryRouter>
    </ApiClientProvider>
  </QueryClientProvider></AuthSessionContext.Provider>,
))
