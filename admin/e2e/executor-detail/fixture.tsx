import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { initializeLocalization } from '../../src/i18n/i18n'
import { activateTeamContent, readTeamContentContext } from '../../src/lib/team-content-context'
import { ComputerDetailContent } from '../../src/pages/ComputerDetailPage'
import { ProjectComputersSection } from '../../src/pages/project/settings/ProjectComputersSection'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import '../../src/styles.css'

// Other screenshot journeys supply their own routed computer. The opt-in
// sample answers every API request in memory, including unrecognised writes.
const params = new URLSearchParams(window.location.search)
const readFailure = params.get('readFailure') ?? ''
// Keep a one-shot failure visible until the tester can press Retry. Re-entering
// T3 after Codex still refreshes the cached result on mount.
if (readFailure.startsWith('t3') && params.get('poll') !== 'on') focusManager.setFocused(false)
if (params.get('sample') === '1') {
  const { createComputerAnswers } = await import('./answers.mjs')
  const { answer } = createComputerAnswers({ readFailure })
  const assets = window.fetch.bind(window)
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, window.location.origin)
    if (!url.pathname.startsWith('/api/')) return assets(input, init)
    const request = new Request(input, init)
    const body = request.body ? await request.json() : null
    const result = answer(url.href, request.method, body)
    return Response.json(result.json, { status: result.status ?? 200 })
  }
}
const client = createApiClient({ baseUrl: '', token: 'executor-detail-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const root = document.querySelector('#root')
const projectView = params.has('project')
// The project's Computers section names the reader's team, which it reads from the signed-in session.
const context = { organizationId: '22222222-2222-4222-8222-222222222222', teamId: '77777777-7777-4777-8777-777777777777' }
const userId = '11111111-1111-4111-8111-111111111111'
if (!readTeamContentContext().key) activateTeamContent({ apiOrigin: window.location.origin, ...context, userId })
const session = {
  me: {
    auth: { providerType: 'local' },
    context,
    memberships: [],
    user: { id: userId, roleIds: ['member'] },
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
              teamId={context.teamId} teamName="Product" viewerUserId={userId} />} />
            <Route path="/project-executors" element={<ProjectComputersSection projectId="11111111-1111-4111-8111-111111111111" />} />
          </Routes>
        </main></LocalBackProvider>
      </MemoryRouter>
    </ApiClientProvider>
  </QueryClientProvider></AuthSessionContext.Provider>,
))
