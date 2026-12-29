import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider, Outlet } from 'react-router-dom'
import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

import { AgentConversationBrowser } from '../../src/components/features/agents/conversations/AgentConversationBrowser'
import { AgentConversationList } from '../../src/components/features/agents/conversations/AgentConversationList'
import type { AgentRecord } from '../../src/lib/api-client'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { AgentCommunicationPage } from '../../src/pages/AgentCommunicationPage'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { PhoneNavigationProvider } from '../../src/layouts/admin-shell/PhoneNavigationProvider'
import { ShellStateProvider } from '../../src/providers/ShellStateContext'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { initializeLocalization } from '../../src/i18n/i18n'
import { installCommunicationSample } from './standalone'
import '../../src/styles.css'

const agent = {
  id: '00000000-0000-4000-8000-000000000001', name: 'Coordinator', role: 'Coordinator',
} as AgentRecord
const session = { token: null, me: null } as AuthSessionContextValue
const sample = new URLSearchParams(location.search).get('sample')
if (sample) installCommunicationSample(sample, agent.id)
const client = createApiClient({ baseUrl: '', token: 'communication-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const browser = <div className="h-screen overflow-y-auto bg-[var(--main)] text-[var(--tx)]">
  {new URLSearchParams(location.search).has('activity') ? (
    <AgentConversationList agentId={agent.id} />
  ) : (
    <AgentConversationBrowser
      activeThreadId={null} agent={agent}
      channelId="00000000-0000-4000-8000-000000000003"
      layout="tab"
    />
  )}
</div>
const noAction = () => undefined
const FixtureShell = () => <ShellStateProvider value={{
  openDrawer: noAction, onLogout: noAction, onCreateAgent: noAction,
  onCreateChannel: noAction, onSelectAgent: noAction,
  shellItems: { items: [], handlers: {} }, rootItemsEnabled: false,
  teamLabel: 'Fixture', controls: { team: null, account: null },
}}><PhoneNavigationProvider><Outlet /></PhoneNavigationProvider></ShellStateProvider>
const router = createMemoryRouter([{ element: <FixtureShell />, children: [
  { path: '/admin/agents/:agentId/communications/:communicationId', element: <AgentCommunicationPage /> },
  { path: '*', element: browser },
] }], { initialEntries: [`/admin/agents/${agent.id}?tab=activity`] })

await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <AuthSessionContext.Provider value={session}>
    <QueryClientProvider client={queries}><ApiClientProvider client={client}>
      <LocalBackProvider><ToastProvider><RouterProvider router={router} /></ToastProvider></LocalBackProvider>
    </ApiClientProvider></QueryClientProvider>
  </AuthSessionContext.Provider>,
)
