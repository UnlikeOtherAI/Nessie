import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { initializeLocalization } from '../../src/i18n/i18n'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { CommsAccountsPage } from '../../src/pages/CommsAccountsPage'
import { CommsPage } from '../../src/pages/CommsPage'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { AssistantFixtureProvider } from '../help-header/AssistantFixtureProvider'
import { NavigationFixtureFrame } from '../support/NavigationFixtureFrame'
import '../../src/styles.css'

const state = await fetch('/api/__fixture/state').then(response => response.json()) as {
  organizationId: string; teamId: string; userId: string;
}
activateTeamContent({ apiOrigin: window.location.origin, userId: state.userId,
  organizationId: state.organizationId, teamId: state.teamId })
const client = createApiClient({ baseUrl: '', token: 'synthetic-whatsapp-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const me = { auth: { providerType: 'local' }, user: { id: state.userId, displayName: 'Reviewer', roleIds: ['admin'] },
  session: { sessionId: 'whatsapp-fixture-session' },
  context: { organizationId: state.organizationId, teamId: state.teamId }, memberships: [] }
await initializeLocalization()
document.documentElement.dataset.theme = 'nessie'
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('WhatsApp fixture root is missing.')
createRoot(root).render(
  <QueryClientProvider client={queries}>
    <AuthSessionContext.Provider value={{ me, token: 'synthetic-whatsapp-fixture' } as never}>
      <ApiClientProvider client={client}>
        <BrowserRouter><ToastProvider><AssistantFixtureProvider><Routes><Route element={<NavigationFixtureFrame />}>
          <Route path="/comms/accounts" element={<CommsAccountsPage />} />
          <Route path="/comms/accounts/:id" element={<CommsAccountsPage />} />
          <Route path="/comms/inbox" element={<CommsPage />} />
          <Route path="/comms/conversations/:id" element={<CommsPage />} />
        </Route></Routes></AssistantFixtureProvider></ToastProvider></BrowserRouter>
      </ApiClientProvider>
    </AuthSessionContext.Provider>
  </QueryClientProvider>,
)
