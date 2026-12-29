import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { useTranslation } from 'react-i18next'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'

import { OutboxConversationChip } from '../../src/components/features/comms/outbox/OutboxConversationChip'
import { OutboxRequestCard } from '../../src/components/features/comms/outbox/OutboxRequestCard'
import { OUTBOX_PATH } from '../../src/facades/comms/outbox-model'
import { SidebarMenu } from '../../src/components/shared/sidebar-menu'
import { useOutboxSummary } from '../../src/facades/comms/outbox'
import { initializeLocalization } from '../../src/i18n/i18n'
import { buildClientsMenuModel } from '../../src/layouts/admin-shell/clients-menu/buildClientsMenuModel'
import { useClientsMenuExpansion } from '../../src/layouts/admin-shell/clients-menu/useClientsMenuExpansion'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { CommsTrackingSettingsPage } from '../../src/pages/comms/CommsTrackingSettingsPage'
import { CommsSalesLifecyclePage } from '../../src/pages/comms/CommsSalesLifecyclePage'
import { CommsOutboxPage } from '../../src/pages/comms/CommsOutboxPage'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import { AssistantFixtureProvider } from '../help-header/AssistantFixtureProvider'
import { installOutboxApi } from './mock-api'
import { CONVERSATION_ID, ID, ITEMS, REVIEWER } from './mock-data'
import '../../src/styles.css'

/**
 * Clients › Outbox, the real page over a mocked API in the contract's own
 * shapes (docs/standards/clients-outbox.md): sending, scheduling, sending
 * back, skipping and editing go through the page's own hooks and change the
 * mock's state, so the whole review can be clicked through. Switches, in the
 * query string:
 *   path=<route>   /comms/outbox, /comms/outbox?view=sent, /comms/outbox/<item id>,
 *                  /fixture/card (the request card), /fixture/conversation (the Inbox doorway)
 *   state=empty    a team whose agents have prepared nothing yet
 *   state=legacy   a team with unsent messages whose sales stages have not been enabled
 *   state=paged    one review draft per page, with more waiting on the server
 *   state=held     sending The Plough Inn's text finds the number held by someone else
 *   state=changed  another reviewer saves a message just before this one's first edit
 *   state=unsaved  every edit fails on the server
 *   state=readonly the reader may read every message and change none (`canChange` and `canSend` false)
 *   theme=<name>   the admin theme, `nessie` by default
 */

const params = new URLSearchParams(window.location.search)
const state = params.get('state')
const historicalBounce = state === 'historical-bounce'
installOutboxApi(historicalBounce
  ? ITEMS.filter(item => item.id === ID.bell).map(item => ({ ...item, deliveryReport: 'failed_full' }))
  : state === 'empty' ? [] : state === 'readonly'
  ? ITEMS.map((item) => ({ ...item, canChange: false, canSend: false }))
  : state === 'legacy' ? ITEMS.filter(item => item.status !== 'sent') : ITEMS,
  { changed: state === 'changed', held: state === 'held', unsaved: state === 'unsaved', readonly: state === 'readonly',
    legacy: state === 'legacy', paged: state === 'paged', historicalBounce })

/** The admin's Clients column beside the page, so the Outbox is seen where it lives: above the Inbox. */
const Shell = ({ children }: { children: ReactNode }) => {
  const { pathname, search } = useLocation()
  const { t: comms } = useTranslation('comms')
  const { t: outbox } = useTranslation('commsOutbox')
  const { controller } = useClientsMenuExpansion()
  const summary = useOutboxSummary()
  const menu = buildClientsMenuModel({
    accounts: [{ id: 'sales', label: 'sales@rush.example', provider: 'email' }],
    contactCounts: { all: 312, suggestions: 0, unlinked: 0 },
    counts: { all: 4, assigned: 3, mine: 2, unassigned: 1 },
    onAddChannel: () => undefined, onCreateContact: () => undefined, onCreateList: () => undefined,
    onDeleteList: () => undefined,
    outbox: { counts: summary.data?.counts ?? { scheduled: 0, sent: 0, skipped: 0, to_review: 0, with_agent: 0 },
      stages: summary.data?.lifecycle ?? [], lifecycleLabel: comms('navigation.lifecycle'), t: outbox },
    pathname, search, t: { comms }, teamOpenCounts: {}, teams: [],
  })
  return (
    <div className="flex h-dvh min-h-0 bg-[color:var(--bg)] text-[color:var(--tx)]">
      <div className="hidden w-64 shrink-0 overflow-y-auto md:block"><SidebarMenu expansion={controller} model={menu} /></div>
      <main className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[color:var(--main)]">{children}</main>
    </div>
  )
}

/** The doorways, drawn as they sit in a conversation: the request's card and the Inbox chip. */
const Doorway = ({ children }: { children: ReactNode }) => (
  <div className="max-w-xl p-6">{children}</div>
)

const Fixture = () => (
  <Routes>
    <Route element={<Shell><CommsSalesLifecyclePage /></Shell>} path="/comms/sales-lifecycle" />
    <Route element={<Shell><CommsTrackingSettingsPage /></Shell>} path="/comms/email-tracking" />
    <Route element={<Shell><CommsOutboxPage /></Shell>} path={OUTBOX_PATH} />
    <Route element={<Shell><CommsOutboxPage /></Shell>} path={`${OUTBOX_PATH}/:itemId`} />
    <Route element={<Shell><Doorway><OutboxRequestCard metadata={{ outboxRequestRef: { requestId: ID.pubs,
      schemaVersion: 1 } }} /></Doorway></Shell>} path="/fixture/card" />
    <Route element={<Shell><Doorway><OutboxConversationChip conversationId={CONVERSATION_ID} /></Doorway></Shell>}
      path="/fixture/conversation" />
    <Route element={<Shell><p className="p-6 text-sm">A page outside the Outbox.</p></Shell>} path="*" />
  </Routes>
)

const me = {
  auth: { providerType: 'local' },
  user: { id: '00000000-0000-4000-8000-000000000002', displayName: REVIEWER, roleIds: [] },
  context: { organizationId: 'org', teamId: 'team' },
  memberships: [{ organizationId: 'org', organizationName: 'Rush', projects: [{ projectId: 'project',
    projectName: 'Rush', teams: [{ teamId: 'team', teamName: 'Sales' }] }] }],
}

const client = createApiClient({ baseUrl: '', token: 'outbox-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const session = { me, token: 'outbox-fixture' } as never
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Outbox fixture root is missing.')
document.documentElement.dataset.theme = params.get('theme') ?? 'nessie'
void initializeLocalization().then(() => {
  createRoot(root).render(
    <QueryClientProvider client={queries}>
      <AuthSessionContext.Provider value={session}>
        <ApiClientProvider client={client}>
          <MemoryRouter initialEntries={[params.get('path') ?? OUTBOX_PATH]}>
            <LocalBackProvider><AssistantFixtureProvider><Fixture /></AssistantFixtureProvider></LocalBackProvider>
          </MemoryRouter>
        </ApiClientProvider>
      </AuthSessionContext.Provider>
    </QueryClientProvider>,
  )
})
