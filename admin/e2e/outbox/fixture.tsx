import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { useTranslation } from 'react-i18next'
import { MemoryRouter, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom'

import { OutboxScreen } from '../../src/components/features/comms/outbox/OutboxScreen'
import {
  nextOutboxItem, OUTBOX_PATH, OUTBOX_VIEWS, outboxCount, outboxCriteria, outboxItemPath, outboxPath,
  type OutboxItem, type OutboxView,
} from '../../src/components/features/comms/outbox/outbox-model'
import { SidebarMenu } from '../../src/components/shared/sidebar-menu'
import { initializeLocalization } from '../../src/i18n/i18n'
import { buildClientsMenuModel } from '../../src/layouts/admin-shell/clients-menu/buildClientsMenuModel'
import { useClientsMenuExpansion } from '../../src/layouts/admin-shell/clients-menu/useClientsMenuExpansion'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import { AssistantFixtureProvider } from '../help-header/AssistantFixtureProvider'
import { NavigationFixtureFrame } from '../support/NavigationFixtureFrame'
import { ITEMS, NOW, REQUESTS, REVIEWER } from './mock-data'
import '../../src/styles.css'

/**
 * Clients › Outbox, drawn over invented data with no API: the design the
 * stored, sendable Outbox is built against (docs/plans/2026-11-05-clients-outbox.md).
 * Sending, sending back, skipping and editing change the fixture's own state,
 * so the whole review can be clicked through. Switches, in the query string:
 *   path=<route>   /comms/outbox, /comms/outbox?view=sent, /comms/outbox/<item id>
 *   state=empty    a team whose agents have prepared nothing yet
 *   theme=<name>   the admin theme, `nessie` by default
 */

const params = new URLSearchParams(window.location.search)
const empty = params.get('state') === 'empty'

// Nothing here reads the API; an avatar's directory lookup is answered "not found" rather than left hanging.
const network = window.fetch.bind(window)
window.fetch = async (input, init) => {
  const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (!new URL(href, window.location.href).pathname.startsWith('/api/')) return network(input, init)
  return new Response(JSON.stringify({ code: 'NOT_FOUND', message: 'The Outbox fixture has no API.' }),
    { headers: { 'content-type': 'application/json' }, status: 404 })
}

const at = (): string => new Date(NOW + 60_000).toISOString()

type SetItems = (next: (items: OutboxItem[]) => OutboxItem[]) => void

const Outbox = ({ items, setItems }: { items: OutboxItem[]; setItems: SetItems }) => {
  const navigate = useNavigate()
  const { itemId } = useParams()
  const { search } = useLocation()
  const criteria = outboxCriteria(search)
  const [justSent, setJustSent] = useState<{ forId: string; name: string } | null>(null)
  const update = (id: string, change: (item: OutboxItem) => OutboxItem) =>
    setItems((list) => list.map((item) => (item.id === id ? change(item) : item)))
  // Answering one opens the next in the same list, so a reviewer never goes back to the list between them.
  const advance = (id: string) => {
    const next = nextOutboxItem(items, criteria, id)
    void navigate(next ? outboxItemPath(next.id, criteria) : outboxPath(criteria))
    return next
  }
  return (
    <OutboxScreen
      actionsFor={(item) => ({
        onChange: (message) => update(item.id, (current) => ({ ...current, message })),
        onRestore: () => update(item.id, (current) => ({ ...current, skipped: undefined, status: 'to_review' })),
        onSend: () => {
          update(item.id, (current) => ({ ...current, sent: { at: at(), by: REVIEWER,
            conversationHref: '/comms/inbox' }, status: 'sent' }))
          const next = advance(item.id)
          setJustSent(next ? { forId: next.id, name: item.recipient.business ?? item.recipient.name } : null)
        },
        onSendBack: (note, everyWaiting) => {
          const sentBack = { at: at(), by: REVIEWER, note }
          setItems((list) => list.map((current) => current.id === item.id
            || (everyWaiting && current.requestId === item.requestId && current.status === 'to_review')
            ? { ...current, sentBack, status: 'with_agent' } : current))
          setJustSent(null)
          if (everyWaiting) void navigate(outboxPath({ view: 'with_agent' }))
          else advance(item.id)
        },
        onSkip: () => {
          update(item.id, (current) => ({ ...current, skipped: { at: at(), by: REVIEWER }, status: 'skipped' }))
          setJustSent(null)
          advance(item.id)
        },
      })}
      criteria={criteria}
      items={items}
      justSent={justSent && justSent.forId === itemId
        ? { name: justSent.name, conversationHref: '/comms/inbox' } : undefined}
      now={NOW}
      onBack={() => void navigate(outboxPath(criteria))}
      onClearRequest={() => void navigate(outboxPath({ view: criteria.view }))}
      requests={REQUESTS}
      selectedId={itemId}
    />
  )
}

/** The admin's Clients column beside the page, so the Outbox is seen where it lives: above the Inbox. */
const Shell = ({ children, items }: { children: ReactNode; items: OutboxItem[] }) => {
  const { pathname, search } = useLocation()
  const { t: comms } = useTranslation('comms')
  const { t: outbox } = useTranslation('commsOutbox')
  const { controller } = useClientsMenuExpansion()
  const counts = Object.fromEntries(OUTBOX_VIEWS.map((view) => [view, outboxCount(items, { view })])) as
    Record<OutboxView, number>
  const menu = buildClientsMenuModel({
    accounts: [{ id: 'sales', label: 'sales@rush.example', provider: 'email' }],
    contactCounts: { all: 312, suggestions: 0, unlinked: 0 },
    counts: { all: 4, assigned: 3, mine: 2, unassigned: 1 },
    onConnectMailbox: () => undefined, onCreateContact: () => undefined, onCreateList: () => undefined,
    onDeleteList: () => undefined,
    outbox: {
      counts,
      requests: REQUESTS.map((request) => ({ id: request.id, title: request.title,
        waiting: outboxCount(items, { request: request.id, view: 'to_review' }) })),
      t: outbox,
    },
    pathname, search, t: { comms }, teamOpenCounts: {}, teams: [],
  })
  return (
    <div className="flex h-dvh min-h-0 bg-[color:var(--bg)] text-[color:var(--tx)]">
      <div className="hidden w-64 shrink-0 overflow-y-auto md:block"><SidebarMenu expansion={controller} model={menu} /></div>
      <main className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[color:var(--main)]">{children}</main>
    </div>
  )
}

const Fixture = () => {
  const [items, setItems] = useState<OutboxItem[]>(empty ? [] : ITEMS)
  const page = <Shell items={items}><Outbox items={items} setItems={setItems} /></Shell>
  return (
    <Routes>
      <Route element={page} path={OUTBOX_PATH} />
      <Route element={page} path={`${OUTBOX_PATH}/:itemId`} />
      <Route element={<Shell items={items}><p className="p-6 text-sm">A page outside the Outbox.</p></Shell>} path="*" />
    </Routes>
  )
}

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
            <AssistantFixtureProvider><Routes><Route element={<NavigationFixtureFrame />}>
              <Route path="*" element={<Fixture />} />
            </Route></Routes></AssistantFixtureProvider>
          </MemoryRouter>
        </ApiClientProvider>
      </AuthSessionContext.Provider>
    </QueryClientProvider>,
  )
})
