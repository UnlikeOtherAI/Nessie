import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { NewCommsConversation } from '../../src/components/features/comms/NewCommsConversation'
import { useCommsEndpoints } from '../../src/facades/comms/hooks'
import { initializeLocalization } from '../../src/i18n/i18n'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { CommsOutboxPage } from '../../src/pages/comms/CommsOutboxPage'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import { ID } from '../outbox/mock-data'
import { installEmailMediaApi } from './mock-api'
import '../../src/styles.css'

const state = new URLSearchParams(location.search).get('state') ?? 'journey'
const api = installEmailMediaApi(state)
Object.assign(window, { emailMediaFixture: api })
const path = state === 'new-email' ? '/comms/conversations'
  : `/comms/outbox/${ID['crown-and-anchor']}${state === 'sent' ? '?view=sent' : ''}`
const client = createApiClient({ baseUrl: '', token: 'email-media-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const session = { token: 'email-media-fixture', me: {
  auth: { providerType: 'local' }, context: { organizationId: 'org', teamId: 'team' },
  user: { id: '00000000-0000-4000-8000-000000000002', displayName: 'Alex Example', roleIds: [] },
} } as never
document.documentElement.dataset.theme = 'nessie'

const ClientsNewEmail = () => {
  const { data } = useCommsEndpoints()
  return <div className="p-4"><NewCommsConversation senders={data?.endpoints.slice(0, 1) ?? []} /></div>
}

void initializeLocalization().then(() => createRoot(document.querySelector('#root')!).render(
  <QueryClientProvider client={queries}>
    <AuthSessionContext.Provider value={session}>
      <ApiClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <LocalBackProvider>
            <main className="flex h-dvh min-h-0 flex-col bg-[color:var(--main)] text-[color:var(--tx)]">
              <Routes>
                <Route element={<CommsOutboxPage />} path="/comms/outbox/:itemId?" />
                <Route element={<ClientsNewEmail />} path="/comms/conversations" />
              </Routes>
            </main>
          </LocalBackProvider>
        </MemoryRouter>
      </ApiClientProvider>
    </AuthSessionContext.Provider>
  </QueryClientProvider>,
))
