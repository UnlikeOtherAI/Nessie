import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import type { DevMachinesResponse, ExecutorSessionCatalog } from '@nessie/schemas'
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'

import { TicketWriters } from '../../src/components/features/dev/work/TicketWriters'
import { executorKeys } from '../../src/facades/executors/keys'
import { initializeLocalization } from '../../src/i18n/i18n'
import { DevSidebarNav } from '../../src/layouts/admin-shell/DevSidebarNav'
import { PhoneNavigationProvider } from '../../src/layouts/admin-shell/PhoneNavigationProvider'
import { bindDevSnapshots } from '../../src/lib/dev-snapshots'
import { activateTeamContent, readTeamContentContext } from '../../src/lib/team-content-context'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { OverlayLayerProvider } from '../../src/navigation/overlay-layer'
import { DevComputerPage } from '../../src/pages/DevComputerPage'
import { DevMachinesPage } from '../../src/pages/DevMachinesPage'
import { DevSessionLogPage } from '../../src/pages/DevSessionLogPage'
import { DevTicketPage } from '../../src/pages/DevTicketPage'
import { DevWorkDoorwayPage, DevWorkPage } from '../../src/pages/DevWorkPage'
import { ShellStateProvider } from '../../src/providers/ShellStateContext'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { createOrganizeAnswers } from './organize-data'
import { createDevWorkAnswers } from '../dev/work-answers'
import { devDoneWork, devMachines } from '../dev/work-data'
import '../../src/styles.css'

/**
 * Dev's ticket-first screens over mock data (`../dev/work-data.ts`), served by
 * a stubbed `fetch` so the pictures need no server.
 *
 * Switches, all in the query string:
 *   path=<route>     where the section stands; `/dev` when absent
 *   state=empty      nothing is being developed and no computer is connected
 *   state=history    the last computer is gone but two tickets finished
 *   t3=none          no T3 Code is connected
 *   sessions=local|reported|page  fail the first T3, Codex or next-page read
 *   sessions=refresh&organize=live&restore=1  refuse a selected T3 refresh on demand
 *   poll=on          let session polling and focus refreshes recover automatically
 *   settings=refuse  refuse the first availability save
 *   machines=retry   refuse the first machine read
 *   machines=stale   refuse the refresh after an edit, then return read-only access
 *   machines=readonly   return read-only access on the first refresh after an edit
 *   machines=missing keep inventory, but return no machines
 *   settings=hold    hold the first save until the journey releases it
 *   theme=<id>       a built-in theme; the product default when absent
 * A route's own query (`view=done`, `view=availability`) rides along as is.
 */
const params = new URLSearchParams(window.location.search)
const historyOnly = params.get('state') === 'history'
const empty = historyOnly || params.get('state') === 'empty'
const ORG = '22222222-0000-4000-8000-000000000001'
const USER = '33333333-0000-4000-8000-000000000001'

// Writes change this copy, so a pressed switch and a pause show their result.
const machines: DevMachinesResponse = structuredClone(devMachines)

const computers = () => empty ? [] : machines.machines.map(machine => ({
  id: machine.id, label: machine.label, status: machine.status,
  scope: { kind: machine.settings.kind === 'team' ? 'organization' : 'private', organizationId: ORG },
  profiles: ['coding_session'], authorizationRevision: 1,
  viewerAccess: { kind: machine.viewer.owns ? 'owner' : 'team' },
  ...(machine.settings.kind === 'team' ? { sharedWithTeam: true } : {}),
  createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z',
}))

const missing = (url: string) => new Response(JSON.stringify({
  error: { code: 'NOT_FOUND', message: `Dev work fixture has no answer for ${url}` },
}), { status: 404, headers: { 'content-type': 'application/json' } })
const devAnswer = createDevWorkAnswers({
  empty: () => empty, machines: () => machines.machines, noT3: params.get('t3') === 'none',
  otherSessions: params.has('sessions'),
})

const sessions = params.get('sessions')
const machineRead = params.get('machines')
// Leave the first refusal in place for manual inspection. The normal ten-second
// poll would otherwise retry it before a person can press Retry, or reload the
// previous page and clear a load-more error without recovering that page.
if ((sessions || machineRead) && params.get('poll') !== 'on') focusManager.setFocused(false)
const recovery = { attempts: 0 }
const refresh = { status: 0, target: '', attempts: 0, writes: 0 }
if (sessions) Object.assign(window, { recovery })
const sessionAnswer = (pathname: string, query: URLSearchParams) => {
  const catalog = pathname === '/api/v1/executors/executor-sessions/catalog'
  const codex = catalog && query.get('source') === 'codex'
  const next = query.get('pageSource') === 'codex' && query.get('cursor') === 'older'
  const recovering = (sessions === 'local' && pathname === '/api/v1/executors/dev/machines/t3-sessions')
    || (sessions === 'reported' && codex) || (sessions === 'page' && catalog && next)
  if (recovering) recovery.attempts += 1
  if (recovering && recovery.attempts === 1) {
    return Response.json({ error: { code: 'BAD_REQUEST', message: 'Session read refused' } }, { status: 400 })
  }
  if (!catalog || (!codex && query.get('source') !== 'all')) return undefined
  const machine = machines.machines[0]!
  return { data: { sections: [{
    source: 'codex', availability: 'reported', nextCursor: sessions === 'page' && !next ? 'older' : null,
    rows: [{
      executorId: machine.id, executorLabel: machine.label, source: 'codex', agent: 'codex',
      sessionId: next ? 'cccc0002-0000-4000-8000-000000000002' : 'cccc0001-0000-4000-8000-000000000001',
      title: next ? 'Review older changes' : 'Review current changes', root: 'website', shared: false,
      status: 'working', updatedAt: new Date(Date.now() - (next ? 60_000 : 0)).toISOString(),
    }],
  }] } satisfies ExecutorSessionCatalog }
}

const organizeAnswer = params.has('organize') ? createOrganizeAnswers(params.get('organize')!) : null
const answer = (url: string, init?: RequestInit): unknown => {
  const { pathname, searchParams } = new URL(url, window.location.origin)
  const organized = organizeAnswer?.(pathname, searchParams, init)
  if (organized !== undefined) return organized
  const session = sessions ? sessionAnswer(pathname, searchParams) : undefined
  if (session !== undefined) return session
  if (historyOnly && pathname === '/api/v1/executors/dev/work' && searchParams.get('view') === 'done') {
    return { data: devDoneWork }
  }
  const dev = devAnswer(url, init)
  if (dev !== undefined) return dev
  if (pathname.startsWith('/api/v1/executors/executor-sessions/catalog')) return { data: { sections: [] } }
  if (pathname.startsWith('/api/v1/executors/executor-sessions')) return { data: [] }
  if (pathname.endsWith('/monitor')) {
    return { data: { online: false, stale: false, subscriptionsVisible: false, snapshot: null } }
  }
  if (pathname === '/api/v1/executors') return { data: computers() }
  return missing(url)
}

const settingsWrites: unknown[] = []
const pauseWrites: unknown[] = []
let machineReadRefused = false
Object.assign(window, { settingsWrites, pauseWrites })
const staticFetch = window.fetch.bind(window)
window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  const { pathname, search } = new URL(raw, window.location.origin)
  if (new URL(raw, window.location.origin).origin === window.location.origin
    && (pathname.startsWith('/__nessie_locales/') || pathname.startsWith('/admin-assets/'))) return staticFetch(input, init)
  if (params.has('restore') && pathname.startsWith('/api/v1/executors/') && sessionStorage.getItem('hold-dev')) {
    await new Promise<void>(resolve => window.addEventListener('resume-dev', () => resolve(), { once: true }))
  }
  if (sessions === 'refresh' && pathname.includes('/t3-sessions')) {
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET')
    if (method !== 'GET') refresh.writes++
    else if (pathname === '/api/v1/executors/dev/machines/t3-sessions'
      && (new URLSearchParams(search).get('executorId') ?? 'all') === refresh.target) {
      refresh.attempts++
      const status = refresh.status
      refresh.status = 0
      if (status) return Response.json({ error: {
        code: status === 403 ? 'FORBIDDEN' : 'UNAVAILABLE', message: 'Session refresh refused',
      } }, { status })
    }
  }
  if (machineRead && pathname === '/api/v1/executors/dev/machines') {
    if (machineRead === 'missing') return Response.json({ data: { machines: [] } })
    if (!machineReadRefused && (machineRead === 'retry' || (machineRead === 'stale' && settingsWrites.length > 0))) {
      machineReadRefused = true
      return Response.json({ error: { code: 'BAD_REQUEST', message: 'Machine read refused' } }, { status: 400 })
    }
    if ((machineRead === 'stale' && machineReadRefused) || (machineRead === 'readonly' && settingsWrites.length > 0)) {
      const rows = machines.machines.map(row => ({ ...row, viewer: { ...row.viewer, owns: false, canManage: false } }))
      return Response.json({ data: { machines: rows } satisfies DevMachinesResponse })
    }
  }
  if (pathname.endsWith('/dev-pause')) {
    pauseWrites.push({ method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : null })
  }
  if (init?.method === 'PUT' && pathname.endsWith('/dev-settings')) {
    settingsWrites.push(JSON.parse(String(init.body)))
    if (settingsWrites.length === 1 && params.get('settings') === 'refuse') {
      return Response.json({ error: { code: 'BAD_REQUEST', message: 'Settings refused' } }, { status: 400 })
    }
    if (settingsWrites.length === 1 && params.get('settings') === 'hold') {
      await new Promise<void>(resolve => window.addEventListener('resume-save', () => resolve(), { once: true }))
    }
  }
  const result = await answer(pathname + search, init)
  return result instanceof Response ? result : new Response(JSON.stringify(result), {
    headers: { 'content-type': 'application/json' }, status: 200,
  })
}) as typeof window.fetch

const noAction = () => undefined
const layer = () => document.querySelector<HTMLElement>('main')
if (!readTeamContentContext().key) activateTeamContent({
  apiOrigin: window.location.origin, userId: USER, organizationId: ORG,
  teamId: `dev-work-fixture:${window.location.search}`,
})

const Fixture = () => {
  const { pathname, search } = useLocation()
  // A phone shows one of the two, as the shell does: the menu is the section's root there.
  const onPage = pathname !== '/dev'
  return (
    <div className="flex min-h-screen flex-col bg-[color:var(--bg)] text-[color:var(--tx)] md:flex-row">
      <div className={`${onPage ? 'hidden md:block' : 'block'} w-full shrink-0 md:w-72 md:min-h-screen md:self-stretch`}>
        <DevSidebarNav pathname={pathname} />
      </div>
      <main className={`${onPage ? 'flex' : 'hidden md:flex'} min-h-screen min-w-0 flex-1 flex-col`}
        data-fixture-path={pathname} data-fixture-search={search}>
        <Routes>
          <Route element={<TicketWriters taskId="10000000-0000-4000-8000-000000000002"
            workIds={['61000000-0000-4000-8000-000000000001']} />} path="/fixture-ticket-writers" />
          <Route element={<DevMachinesPage />} path="/dev/machines" />
          <Route element={<OverlayLayerProvider element={layer}><DevComputerPage /></OverlayLayerProvider>}
            path="/dev/computers/:executorId" />
          <Route element={<DevWorkDoorwayPage />} path="/dev/work" />
          <Route element={<DevTicketPage />} path="/dev/work/:taskId" />
          <Route element={<DevSessionLogPage />} path="/dev/work/:taskId/sessions/:sessionId" />
          <Route element={<DevWorkPage />} path="*" />
        </Routes>
      </main>
    </div>
  )
}

const entry = new URL(params.get('path') ?? '/dev', window.location.origin)
const client = createApiClient({ baseUrl: '', token: 'dev-work-fixture' })
// The lazy sidebar can mount just after Work and otherwise retry its failed read.
const queries = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: !sessions && !machineRead } } })
if (sessions === 'refresh') {
  const failT3Read = (status: 403 | 503, executorId?: string) => {
    Object.assign(refresh, { status, target: executorId ?? 'all', attempts: 0 })
    const queryKey = executorKeys.localT3Sessions(readTeamContentContext().generation, executorId)
    return queries.refetchQueries({ queryKey, exact: true })
  }
  Object.assign(window, { failT3Read, t3Refresh: refresh })
}
if (params.has('restore')) {
  const cache = bindDevSnapshots(queries, readTeamContentContext())
  cache.activate('fixture')
  window.addEventListener('pagehide', cache.flush)
}
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Dev work fixture root is missing.')
document.documentElement.dataset.theme = params.get('theme') ?? 'nessie'
void initializeLocalization().then(() => {
  createRoot(root).render(
    <QueryClientProvider client={queries}>
      <ApiClientProvider client={client}>
        <MemoryRouter initialEntries={[{ pathname: entry.pathname, search: entry.search }]}>
          <LocalBackProvider><ShellStateProvider value={{
            openDrawer: noAction, onLogout: noAction, onCreateAgent: noAction,
            onCreateChannel: noAction, onSelectAgent: noAction,
            shellItems: { items: [], handlers: {} }, rootItemsEnabled: false,
            teamLabel: 'Fixture', controls: { team: null, account: null },
          }}><PhoneNavigationProvider>
            <ToastProvider><Fixture /></ToastProvider>
          </PhoneNavigationProvider></ShellStateProvider></LocalBackProvider>
        </MemoryRouter>
      </ApiClientProvider>
    </QueryClientProvider>,
  )
})
