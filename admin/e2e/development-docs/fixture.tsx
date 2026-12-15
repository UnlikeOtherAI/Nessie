import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { summarizePendingRequests, type ExecutorSessionRequest } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'

import { initializeLocalization } from '../../src/i18n/i18n'
import { DevSidebarNav } from '../../src/layouts/admin-shell/DevSidebarNav'
import { PhoneNavigationProvider } from '../../src/layouts/admin-shell/PhoneNavigationProvider'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { DevSessionPage } from '../../src/pages/DevSessionPage'
import { DevWorkPage } from '../../src/pages/DevWorkPage'
import { ShellStateProvider } from '../../src/providers/ShellStateContext'
import { ToastProvider } from '../../src/providers/ToastProvider'
import '../../src/styles.css'

/**
 * The Dev section over invented demo data, for the pictures on the public
 * Development guide and article (web/src/pages/development*.tsx). The same
 * components the routed section renders; the API is a stubbed `fetch`. The
 * repositories, tickets and computers are made up, so nothing private can
 * reach a published screenshot.
 *
 *   page=watch   the watched session (with its approval card) instead of the list
 *   answered=1   the approval has already been answered
 */

const NOW = Date.now()
const minutesAgo = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString()

const BUILD_MAC = '11111111-0000-4000-8000-0000000000a1'
const LINUX_BOX = '11111111-0000-4000-8000-0000000000a2'
const TEST_PC = '11111111-0000-4000-8000-0000000000a3'
const ORG = '22222222-0000-4000-8000-0000000000a1'

const SESSIONS = [
  { agent: 'claude', executorId: BUILD_MAC, executorLabel: 'Build Mac', root: 'harbour-web',
    sessionId: 'dddd0001-0000-4000-8000-000000000001', shared: false, status: 'working',
    title: 'HAR-42 Opening hours on the booking page', totalCostUsd: 0.64, turn: 3, updatedAt: minutesAgo(1) },
  { agent: 'codex', executorId: LINUX_BOX, executorLabel: 'Linux build box', root: 'harbour-api',
    sessionId: 'dddd0002-0000-4000-8000-000000000002', shared: true, status: 'working',
    title: 'HAR-39 Faster availability search', totalCostUsd: 0.31, turn: 2, updatedAt: minutesAgo(4) },
  { agent: 'claude', executorId: BUILD_MAC, executorLabel: 'Build Mac', root: 'harbour-web',
    sessionId: 'dddd0003-0000-4000-8000-000000000003', shared: false, status: 'starting',
    title: 'HAR-37 Translate the confirmation email', totalCostUsd: 0, turn: 0, updatedAt: minutesAgo(6) },
  { agent: 'terminal', executorId: LINUX_BOX, executorLabel: 'Linux build box', root: 'harbour-api',
    sessionId: 'dddd0004-0000-4000-8000-000000000004', shared: true, status: 'unknown',
    title: 'pnpm dev', totalCostUsd: 0, turn: 0, updatedAt: minutesAgo(95) },
  { agent: 'codex', executorId: BUILD_MAC, executorLabel: 'Build Mac', root: 'harbour-web', origin: 'external' as const,
    sessionId: 'dddd0005-0000-4000-8000-000000000005', shared: false, status: 'unknown',
    title: 'Tidy the release script', totalCostUsd: 0, turn: 0, updatedAt: minutesAgo(60 * 20) },
  { agent: 'claude', executorId: BUILD_MAC, executorLabel: 'Build Mac', root: 'harbour-web',
    sessionId: 'dddd0006-0000-4000-8000-000000000006', shared: false, status: 'closed',
    title: 'HAR-31 Upgrade the date library', totalCostUsd: 1.12, turn: 5, updatedAt: minutesAgo(60 * 7) },
]

const computer = (id: string, label: string, status: string, viewerAccess: object) => ({
  id, label, status, viewerAccess, profiles: ['coding_session'], authorizationRevision: 1,
  scope: { kind: 'private', organizationId: ORG },
  createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z',
})
const COMPUTERS = [
  computer(BUILD_MAC, 'Build Mac', 'online', { kind: 'owner' }),
  { ...computer(LINUX_BOX, 'Linux build box', 'online', { kind: 'team' }), sharedWithTeam: true },
  computer(TEST_PC, 'Test PC', 'offline', { kind: 'owner' }),
]

const COMMAND: ExecutorSessionRequest = {
  answerable: true, command: 'pnpm test -- booking', cwd: 'web',
  decisions: ['accept', 'accept_for_session', 'decline', 'cancel'], id: 'req-tests', kind: 'command',
  justification: 'I added the opening hours and a test for Sunday closures. I want to run the booking tests before I move the ticket to Review.',
  openedAt: minutesAgo(1), status: 'pending', title: 'Run the booking tests',
}

const SCREEN = [
  '\u001b[1mBuild Mac\u001b[0m — harbour-web',
  '',
  '> HAR-42 Opening hours on the booking page',
  '',
  '  Read  web/src/booking/BookingPage.tsx',
  '  Edit  web/src/booking/OpeningHours.tsx',
  '  Edit  web/src/booking/OpeningHours.test.tsx',
  '',
  'Opening hours now show under the date picker, and Sundays are closed.',
  '',
].join('\r\n')

const params = new URLSearchParams(window.location.search)
const watched = SESSIONS[0]!
let requests: ExecutorSessionRequest[] = params.get('answered') === '1' ? [{ ...COMMAND, status: 'answered' }] : [COMMAND]
const entry = params.get('page') === 'watch' ? `/dev/${BUILD_MAC}/${watched.sessionId}` : '/dev'

const rowOf = (row: typeof SESSIONS[number]) => {
  const pending = row === watched ? summarizePendingRequests(requests) : null
  return { ...row, status: pending ? 'waiting_for_input' : row.status, ...(pending ? { pending } : {}) }
}

const delivered = new Set<string>()
const answer = (url: string, init?: RequestInit): unknown => {
  // No ticket is being developed in the demo: the pictures are of the coding sessions.
  if (url.startsWith('/api/v1/executors/dev/work')) return { data: { items: [], other: [], nextCursor: null } }
  if (url.includes('/actions')) {
    const body = init?.body ? JSON.parse(String(init.body)) as { id: string } : null
    if (body) {
      delivered.add(body.id)
      return { data: { id: body.id, state: 'pending', code: null } }
    }
    const id = url.split('/').at(-1) ?? ''
    if (delivered.delete(id)) requests = requests.map((request) => ({ ...request, status: 'answered' }))
    return { data: { id, state: 'accepted', code: 'input_queued' } }
  }
  if (url.startsWith('/api/v1/executors/executor-sessions')) {
    const rows = SESSIONS.map(rowOf)
    return { data: rows, meta: { hasMore: false, nextCursor: null, prevCursor: null, total: rows.length } }
  }
  if (url.includes('/coding-sessions/') && url.split('?')[0]!.endsWith('/view')) {
    const live = rowOf(watched)
    return { data: {
      executorLabel: watched.executorLabel, canShare: true, canInteract: true, online: true,
      conversation: {
        requests, capturedAt: new Date().toISOString(), truncated: false, sendMode: 'managed', canInterrupt: false,
        messages: [
          { id: 'm1', role: 'user', at: null, parts: [{ kind: 'text',
            text: 'HAR-42: show the opening hours under the date picker on the booking page. Sundays are closed.' }] },
          { id: 'm2', role: 'assistant', at: null, parts: [
            { kind: 'text', text: 'Opening hours now show under the date picker, and Sundays are greyed out. I added a test for Sunday closures.' },
            { kind: 'tool_call', name: 'Edit', text: 'OpeningHours.tsx' }] },
        ],
      },
      screen: { ansi: SCREEN, capturedAt: minutesAgo(0), cols: 120, kind: 'terminal', rows: 36 },
      session: { agent: watched.agent, root: watched.root, sessionId: watched.sessionId, status: live.status,
        title: watched.title, totalCostUsd: watched.totalCostUsd, turn: watched.turn, updatedAt: watched.updatedAt,
        ...(live.pending ? { pending: live.pending } : {}) },
    } }
  }
  if (url.includes('/monitor')) return { data: { online: true, stale: false, subscriptionsVisible: false, snapshot: null } }
  if (url.includes('/access')) return { data: { canManage: false, executorId: BUILD_MAC } }
  if (url.startsWith('/api/v1/executors')) return { data: COMPUTERS }
  throw new Error(`Development docs fixture has no answer for ${url}`)
}

window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  const { pathname, search } = new URL(raw, window.location.origin)
  return Promise.resolve(new Response(JSON.stringify(answer(pathname + search, init)), {
    headers: { 'content-type': 'application/json' }, status: 200,
  }))
}) as typeof window.fetch

const noAction = () => undefined

const Fixture = () => {
  const { pathname } = useLocation()
  const watching = pathname !== '/dev'
  return (
    <div className="flex min-h-screen flex-col bg-[color:var(--bg)] text-[color:var(--tx)] md:flex-row">
      <div className={`${watching ? 'hidden md:block' : 'block'} w-full shrink-0 md:w-72 md:min-h-screen md:self-stretch`}>
        <DevSidebarNav pathname={pathname} />
      </div>
      <main className={`${watching ? 'flex' : 'hidden md:flex'} min-h-screen min-w-0 flex-1 flex-col`}>
        <Routes>
          <Route element={<DevSessionPage />} path="/dev/:executorId/:sessionId" />
          <Route element={<DevWorkPage />} path="*" />
        </Routes>
      </main>
    </div>
  )
}

const client = createApiClient({ baseUrl: '', token: 'development-docs-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Development docs fixture root is missing.')
document.documentElement.dataset.theme = 'nessie'
void initializeLocalization().then(() => {
  createRoot(root).render(
    <QueryClientProvider client={queries}>
      <ApiClientProvider client={client}>
        <MemoryRouter initialEntries={[entry]}>
          <LocalBackProvider><ShellStateProvider value={{
            openDrawer: noAction, onLogout: noAction, onCreateAgent: noAction,
            onCreateChannel: noAction, onSelectAgent: noAction,
            shellItems: { items: [], handlers: {} }, rootItemsEnabled: false,
            teamLabel: 'UnlikeOtherAI', controls: { team: null, account: null },
          }}><PhoneNavigationProvider><ToastProvider>
            <Fixture />
          </ToastProvider></PhoneNavigationProvider></ShellStateProvider></LocalBackProvider>
        </MemoryRouter>
      </ApiClientProvider>
    </QueryClientProvider>,
  )
})
