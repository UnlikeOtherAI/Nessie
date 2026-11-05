import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { useTranslation } from 'react-i18next'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { SidebarMenu } from '../../src/components/shared/sidebar-menu'
import { OutboxConversationChip } from '../../src/components/features/comms/outbox/OutboxDoorways'
import { ChannelMessageBody } from '../../src/components/features/channels/ChannelMessageBody'
import type { ThreadMessageRecord } from '../../src/lib/api-client'
import { useOutboxSummary } from '../../src/facades/comms/outbox'
import { initializeLocalization } from '../../src/i18n/i18n'
import { buildClientsMenuModel } from '../../src/layouts/admin-shell/clients-menu/buildClientsMenuModel'
import { useClientsMenuExpansion } from '../../src/layouts/admin-shell/clients-menu/useClientsMenuExpansion'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { CommsOutboxPage } from '../../src/pages/comms/CommsOutboxPage'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { AssistantFixtureProvider } from '../help-header/AssistantFixtureProvider'
import { NavigationFixtureFrame } from '../support/NavigationFixtureFrame'
import '../../src/styles.css'

// All Outbox requests go to the real fixture API/database. Only avatar lookups are absent.
const state = await fetch('/api/__fixture/state').then(response => response.json()) as {
  organizationId: string; teamId: string; userId: string; threadId: string;
}
const card = await fetch('/api/__fixture/card').then(response => response.json()) as ThreadMessageRecord
activateTeamContent({ apiOrigin: window.location.origin, userId: state.userId,
  organizationId: state.organizationId, teamId: state.teamId })
const params = new URLSearchParams(window.location.search)
const Shell = () => {
  const { pathname, search } = useLocation()
  const { t: comms } = useTranslation('comms')
  const { t: outbox } = useTranslation('commsOutbox')
  const summary = useOutboxSummary()
  const { controller } = useClientsMenuExpansion()
  const model = buildClientsMenuModel({ accounts: [], counts: undefined, hasCrm: false,
    onConnectMailbox: () => undefined, onCreateContact: () => undefined, onCreateList: () => undefined,
    onDeleteList: () => undefined, pathname, search, t: { comms }, teamOpenCounts: {}, teams: [],
    outbox: { counts: summary.data?.counts ?? { to_review: 0, with_agent: 0, sent: 0, skipped: 0 },
      requests: summary.data?.requests ?? [], t: outbox } })
  return (
    <div className="flex h-dvh min-h-0 bg-[color:var(--bg)] text-[color:var(--tx)]">
      <div className="hidden w-64 shrink-0 overflow-y-auto md:block"><SidebarMenu expansion={controller} model={model} /></div>
      <main data-outbox-route={pathname + search} className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[color:var(--main)]">
        <Routes>
          <Route path="/comms/outbox" element={<CommsOutboxPage />} />
          <Route path="/comms/outbox/:itemId" element={<CommsOutboxPage />} />
          <Route path="/comms/conversations/:conversationId" element={(
            <div className="p-6"><h1>Inbox conversation</h1><InboxOrigin /></div>
          )} />
          <Route path="*" element={<div className="p-6"><RequestOrigin /></div>} />
        </Routes>
      </main>
    </div>
  )
}
const InboxOrigin = () => {
  const id = useLocation().pathname.split('/').at(-1)!
  return <OutboxConversationChip conversationId={id} />
}
const noop = () => undefined
const RequestOrigin = () => <ChannelMessageBody readOnly message={card} canDelete={false} canEdit={false}
  meUserId={state.userId} token={null} isExternalAgentConversation={false} renderContent={text => text}
  isEditingMessage={false} editingContent="" updatePending={false} onStartEdit={noop}
  onChangeEditingContent={noop} onSubmitEdit={noop} onCancelEdit={noop} onAddReaction={noop}
  onConfirmDelete={noop} resolveReactorName={() => 'Reviewer'} />
const client = createApiClient({ baseUrl: '', token: 'synthetic-outbox-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const me = { auth: { providerType: 'local' }, user: { id: state.userId, displayName: 'Reviewer', roleIds: [] },
  session: { sessionId: 'outbox-fixture-session' },
  context: { organizationId: state.organizationId, teamId: state.teamId }, memberships: [] }
await initializeLocalization()
document.documentElement.dataset.theme = 'nessie'
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Outbox fixture root is missing.')
createRoot(root).render(
  <QueryClientProvider client={queries}>
    <AuthSessionContext.Provider value={{ me, token: 'synthetic-outbox-fixture' } as never}>
      <ApiClientProvider client={client}>
        <MemoryRouter initialEntries={[params.get('path') ?? '/request']}>
          <ToastProvider><AssistantFixtureProvider><Routes><Route element={<NavigationFixtureFrame />}>
            <Route path="*" element={<Shell />} />
          </Route></Routes></AssistantFixtureProvider></ToastProvider>
        </MemoryRouter>
      </ApiClientProvider>
    </AuthSessionContext.Provider>
  </QueryClientProvider>,
)
