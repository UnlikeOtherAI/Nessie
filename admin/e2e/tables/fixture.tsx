import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { initializeLocalization } from '../../src/i18n/i18n'
import { PhoneNavigationProvider } from '../../src/layouts/admin-shell/PhoneNavigationProvider'
import { activateTeamContent, readTeamContentContext } from '../../src/lib/team-content-context'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { TablePage, TableRowPage, TablesDeletedPage, TablesImportPage, TablesPage } from '../../src/pages/TablesPage'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import { ShellStateProvider } from '../../src/providers/ShellStateContext'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { installTablesApi, type TablesFixtureSwitches } from './mock-api'
import { ORG, TABLE_ID, TEAM, USER } from './mock-data'
import '../../src/styles.css'
import '../../src/providers/notifications.css'

/**
 * The Tables screens over mock data: the real pages and dialogs, fed by a
 * stubbed `fetch` in the `/api/tables` wire shapes (./mock-api.ts).
 *
 * Switches, all in the query string:
 *   page=list|table|deleted|import|row  which screen (default list)
 *   list=first|returning|many|creating|failed|firstDeleted
 *                          the team's tables: none, four, thirteen (the name
 *                          search shows), the database being made, it could
 *                          not be made, or none left but some in the bin
 *   failureCode=1          with list=failed: the reader is an owner or admin and
 *                          the server sends why
 *   create=ok|preparing|unavailable|refused
 *                          what Create table meets: made at once, made after
 *                          two "being created" answers, the database cannot be
 *                          reached, or a refusal the dialog shows
 *   table=ok|deleted|missing|error
 *                          with page=table: Venues, deleted, not found, or unreachable
 *   tableId=plain          with page=table: a project's table with no
 *                          description and no saved views
 *   view=<id>              with page=table: a saved view is open (mock-data.ts → VIEW_ID)
 *   bin=some|empty         what Recently deleted holds
 *   admin=1                the reader is an organisation owner or admin
 *   open=<label>           press the control with this accessible name once the
 *                          screen is drawn (a dialog: "New table", "Table settings"…)
 *   theme=<id>             a built-in theme; the product default when absent
 */

const params = new URLSearchParams(window.location.search)
const pick = <T extends string>(name: string, allowed: readonly T[], fallback: T): T => {
  const value = params.get(name)
  return allowed.includes(value as T) ? value as T : fallback
}
const switches: TablesFixtureSwitches = {
  list: pick('list', ['first', 'returning', 'many', 'creating', 'failed', 'firstDeleted'] as const, 'returning'),
  failureCode: params.get('failureCode') === '1',
  create: pick('create', ['ok', 'preparing', 'unavailable', 'refused'] as const, 'ok'),
  table: pick('table', ['ok', 'deleted', 'missing', 'error'] as const, 'ok'),
  bin: pick('bin', ['some', 'empty'] as const, 'some'),
}
const fixture = installTablesApi(switches)
Object.assign(window, { tablesFixture: fixture })

const tableId = params.get('tableId') === 'plain' ? TABLE_ID.plain : TABLE_ID.venues
const page = params.get('page') ?? 'list'
const entry = page === 'table' ? `/tables/${tableId}` : page === 'deleted' ? '/tables/deleted'
  : page === 'import' ? '/tables/import' : page === 'row' ? `/tables/${tableId}/rows/r-1` : '/tables'
const entrySearch = params.get('view') ? `?view=${encodeURIComponent(params.get('view') ?? '')}` : ''

/** `open=<label>`: press that control once it is on screen, as a person would. */
const PressOnArrival = () => {
  useEffect(() => {
    const label = params.get('open')
    if (!label) return undefined
    const timer = window.setInterval(() => {
      const target = [...document.querySelectorAll<HTMLElement>('button, a, [role="menuitem"]')]
        .find((element) => (element.getAttribute('aria-label') ?? element.textContent ?? '').trim() === label)
      if (target) { window.clearInterval(timer); target.click() }
    }, 100)
    return () => window.clearInterval(timer)
  }, [])
  return null
}

/** Where the fixture is standing, for a test to read back. */
const Screen = () => {
  const { pathname, search } = useLocation()
  return (
    <main className="flex h-dvh min-h-0 min-w-0 flex-col bg-[color:var(--main)] text-[color:var(--tx)]"
      data-fixture-path={pathname} data-fixture-search={search}>
      <Routes>
        <Route element={<TablesPage />} path="/tables" />
        <Route element={<TablesDeletedPage />} path="/tables/deleted" />
        <Route element={<TablesImportPage />} path="/tables/import" />
        <Route element={<TablePage />} path="/tables/:tableId" />
        <Route element={<TableRowPage />} path="/tables/:tableId/rows/:rowId" />
        <Route element={<p className="p-6 text-sm">A page outside Tables.</p>} path="*" />
      </Routes>
      <PressOnArrival />
    </main>
  )
}

const me = {
  auth: { providerType: 'local' },
  user: { id: USER, displayName: 'Asha Vellacott', roleIds: params.get('admin') === '1' ? ['owner'] : [],
    superAdmin: false, preferences: {} },
  context: { organizationId: ORG, teamId: TEAM },
  memberships: [{ organizationId: ORG, organizationName: 'Harbour Lane', projects: [] }],
}
if (!readTeamContentContext().key) {
  activateTeamContent({ apiOrigin: window.location.origin, organizationId: ORG, teamId: TEAM, userId: USER })
}
const noAction = () => undefined
const client = createApiClient({ baseUrl: '', token: 'tables-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Tables fixture root is missing.')
document.documentElement.dataset.theme = params.get('theme') ?? 'nessie'
void initializeLocalization().then(() => {
  createRoot(root).render(
    <QueryClientProvider client={queries}>
      <AuthSessionContext.Provider value={{ me, token: 'tables-fixture' } as never}>
        <ApiClientProvider client={client}>
          <MemoryRouter initialEntries={[`${entry}${entrySearch}`]}>
            <LocalBackProvider><ShellStateProvider value={{
              openDrawer: noAction, onLogout: noAction, onCreateAgent: noAction,
              onCreateChannel: noAction, onSelectAgent: noAction,
              shellItems: { items: [], handlers: {} }, rootItemsEnabled: false,
              teamLabel: 'Harbour Lane Sales', controls: { team: null, account: null },
            }}><PhoneNavigationProvider>
              <ToastProvider><Screen /></ToastProvider>
            </PhoneNavigationProvider></ShellStateProvider></LocalBackProvider>
          </MemoryRouter>
        </ApiClientProvider>
      </AuthSessionContext.Provider>
    </QueryClientProvider>,
  )
})
