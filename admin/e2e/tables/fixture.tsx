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
import { TableCard } from '../../src/components/features/tables/card/TableCard'
import { refreshAfterRowWrites } from '../../src/components/features/tables/api'
import { installTablesApi, type TablesFixtureSwitches } from './mock-api'
import { ORG, PROJECT, TABLE_ID, TEAM, USER, VIEW_ID } from './mock-data'
import { HIDDEN_TABLE, IMPORT } from './mock-transfer'
import '../../src/styles.css'
import '../../src/providers/notifications.css'

/**
 * The Tables screens over mock data: the real pages and dialogs, fed by a
 * stubbed `fetch` in the `/api/v1/tables` wire shapes (./mock-api.ts).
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
 *   recover=list|bin|both  first read of each selected list fails with HTTP 500
 *   recover=table|row      first table detail or row read fails with HTTP 500
 *   recover=view           first saved view update fails with HTTP 503
 *   full=1                 with page=table: Venues holds as many rows as a table may
 *   latency=<ms>           every answer waits this long, as a distant server does
 *   rows=ok|error          with page=table: the grid's rows read, or "That took too long"
 *   write=ok|conflict|duplicate|invalid
 *                          what a cell's save meets: saved, someone else changed
 *                          the row first, another row has the value, or it
 *                          does not fit the column
 *   write=gone|restoreConflict
 *                          row 1 deleted elsewhere just before Delete, or
 *                          the first row in Restore would duplicate a value
 *   column=ok|convert|repeats|blanks
 *                          what a column change meets: saved, a type change
 *                          that would empty 38 values, No duplicates while
 *                          values repeat, Can't be empty while cells are blank
 *   then=<label>           after open=, press this menu item (Edit column…)
 *   (view=7c…03 opens the saved summary "By town")
 *   draft=count|rows|deep|cannot|unavailable|error
 *                          what Ask a question meets (./mock-query.ts): a count
 *                          answered in the panel, rows shown in the grid, a
 *                          filter too deep to draw, the model's reason, no
 *                          answer, or a failed request
 *   live=agent             Scout writes to Venues every four seconds
 *   preview=converts|empties
 *                          what a column's type change would empty, before saving
 *   file=ok|workbook|unsupported|unreadable|tooMany
 *                          what reading an import's file meets (./mock-transfer.ts): a
 *                          CSV, an Excel file with two sheets, or a refusal
 *   run=done|skipped|failed
 *                          the import: every row in, 22 rows skipped, or stopped part way
 *   firstImport=1          the team's first import: the database is made first
 *   into=1                 with page=import: the rows go into Venues
 *   upload=1               with page=import: a file is already uploaded (step 2)
 *   resume=done|retry      with page=import: reopen an existing import, optionally failing its first GET
 *   previewRetry=first|sheet   refuse the first preview or a chosen workbook sheet, offer a CSV in Documents
 *   history=full           History lists one change of each kind, with Restore
 *   history=retry          History has two pages and refuses the first read of each
 *   page=card              the table card in a conversation; card=table|view|project|deleted|hidden
 *   project=events|public  the screen is opened from that project's Docs (`/projects/:id/docs/tables…`):
 *                          its list holds only its tables, and new tables start as its own
 *   tables=off             Tables are switched off for the deployment (features.tables)
 *   admin=1                the reader is an organisation owner or admin
 *   open=<label>           press the control with this accessible name once the
 *                          screen is drawn (a dialog: "New table", "Table settings"…)
 *   theme=<id>             a built-in theme; else the journey's TABLES_THEME (window.__tablesFixtureTheme),
 *                          else the product default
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
  recover: pick('recover', ['none', 'list', 'bin', 'both', 'table', 'row', 'view'] as const, 'none'),
  full: params.get('full') === '1',
  latency: Math.max(0, Number(params.get('latency') ?? 0) || 0),
  grid: {
    rows: pick('rows', ['ok', 'error'] as const, 'ok'),
    write: pick('write', ['ok', 'conflict', 'duplicate', 'invalid', 'gone', 'restoreConflict'] as const, 'ok'),
    column: pick('column', ['ok', 'convert', 'repeats', 'blanks'] as const, 'ok'),
  },
  query: {
    draft: pick('draft', ['count', 'rows', 'deep', 'cannot', 'unavailable', 'error'] as const, 'count'),
    live: pick('live', ['off', 'agent'] as const, 'off'),
    preview: pick('preview', ['converts', 'empties'] as const, 'converts'),
  },
  transfer: {
    file: pick('file', ['ok', 'workbook', 'unsupported', 'unreadable', 'tooMany'] as const, 'ok'),
    run: pick('run', ['done', 'skipped', 'failed'] as const, 'done'),
    firstImport: params.get('firstImport') === '1',
    resume: pick('resume', ['off', 'done', 'retry'] as const, 'off'),
    previewRetry: pick('previewRetry', ['off', 'first', 'sheet'] as const, 'off'),
    history: pick('history', ['off', 'full', 'retry'] as const, 'off'),
  },
}
const fixture = installTablesApi(switches)

const tableId = params.get('tableId') === 'plain' ? TABLE_ID.plain : TABLE_ID.venues
const page = params.get('page') ?? 'list'
const projectScope = params.get('project')
const PROJECT_IDS: Record<string, string> = { events: PROJECT.events, public: PROJECT.public }
const base = projectScope && PROJECT_IDS[projectScope] ? `/projects/${PROJECT_IDS[projectScope]}/docs/tables`
  : '/knowledge-base/tables'
const entry = page === 'table' ? `${base}/${tableId}` : page === 'deleted' ? '/knowledge-base/tables/deleted'
  : page === 'import' ? `${base}/import` : page === 'row' ? `${base}/${tableId}/rows/r-1`
    : page === 'card' ? '/card' : base
const importSearch = new URLSearchParams({
  ...(switches.transfer.resume !== 'off' ? { import: IMPORT } : {}),
  ...(params.get('into') === '1' ? { into: TABLE_ID.venues } : {}),
  ...(params.get('upload') === '1' ? { upload: '7f000000-0000-4000-8000-000000000001' } : {}),
  ...(params.get('headings') === 'no' ? { headings: 'no' } : {}),
}).toString()
const entrySearch = params.get('view') ? `?view=${encodeURIComponent(params.get('view') ?? '')}`
  : page === 'import' && importSearch ? `?${importSearch}` : ''

/** `page=card`: the table card as a conversation shows it, in each of its forms. */
const CARD_REFS = {
  table: { tableId: TABLE_ID.venues },
  view: { tableId: TABLE_ID.venues, viewId: VIEW_ID.research },
  project: { tableId: HIDDEN_TABLE, projectId: PROJECT.public },
  deleted: { tableId: TABLE_ID.deleted },
  hidden: { tableId: HIDDEN_TABLE },
}
const cardRef = CARD_REFS[pick('card', ['table', 'view', 'project', 'deleted', 'hidden'] as const, 'table')]

/** On screen at a size a person can press: not hidden, and not a one-pixel copy kept for screen readers. */
const isShown = (element: HTMLElement): boolean => {
  const box = element.getBoundingClientRect()
  return box.width > 1 && box.height > 1 && getComputedStyle(element).visibility !== 'hidden'
}

/** `open=<label>`: press that control once it is on screen, as a person would. */
const PressOnArrival = () => {
  useEffect(() => {
    const label = params.get('open')
    if (!label) return undefined
    const timer = window.setInterval(() => {
      // The control a person can see: a phone and a desktop can each draw their own, one of them hidden. A
      // phone's screen bar names its More menu "More page actions".
      const labels = label === 'More' ? [label, 'More page actions'] : [label]
      const target = [...document.querySelectorAll<HTMLElement>('button, a, [role="menuitem"]')]
        .find((element) => isShown(element)
          && labels.includes((element.getAttribute('aria-label') ?? element.textContent ?? '').trim()))
      if (!target) return
      window.clearInterval(timer)
      target.click()
      const then = params.get('then')
      if (!then) return
      const next = window.setInterval(() => {
        const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]')]
          .find((element) => (element.textContent ?? '').trim() === then)
        if (item) { window.clearInterval(next); item.click() }
      }, 100)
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
        <Route element={<TablesPage />} path="/knowledge-base/tables" />
        <Route element={<TablesDeletedPage />} path="/knowledge-base/tables/deleted" />
        <Route element={<TablesImportPage />} path="/knowledge-base/tables/import" />
        <Route element={<TablePage />} path="/knowledge-base/tables/:tableId" />
        <Route element={<TableRowPage />} path="/knowledge-base/tables/:tableId/rows/:rowId" />
        <Route element={<TablesPage />} path="/projects/:projectId/docs/tables" />
        <Route element={<TablesImportPage />} path="/projects/:projectId/docs/tables/import" />
        <Route element={<TablePage />} path="/projects/:projectId/docs/tables/:tableId" />
        <Route element={<TableRowPage />} path="/projects/:projectId/docs/tables/:tableId/rows/:rowId" />
        <Route element={<div className="max-w-xl p-4"><TableCard metadata={{ tableRef: cardRef }} /></div>}
          path="/card" />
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
  features: { automaticMembership: false, tables: params.get('tables') !== 'off' },
  memberships: [{ organizationId: ORG, organizationName: 'Harbour Lane', projects: [] }],
}
if (!readTeamContentContext().key) {
  activateTeamContent({ apiOrigin: window.location.origin, organizationId: ORG, teamId: TEAM, userId: USER })
}
const noAction = () => undefined
const client = createApiClient({ baseUrl: '', token: 'tables-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
Object.assign(window, { tablesFixture: {
  ...fixture,
  refreshVenues: () => refreshAfterRowWrites(queries, TABLE_ID.venues),
} })
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Tables fixture root is missing.')
const journeyTheme = (window as { __tablesFixtureTheme?: string }).__tablesFixtureTheme
document.documentElement.dataset.theme = params.get('theme') ?? journeyTheme ?? 'nessie'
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
