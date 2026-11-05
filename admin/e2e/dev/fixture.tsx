import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'

import { DevHomePage } from '../../src/pages/DevHomePage'
import { DevSessionPage } from '../../src/pages/DevSessionPage'
import { DevSidebarNav } from '../../src/layouts/admin-shell/DevSidebarNav'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

/**
 * The Dev screens over mock data, the same components the routed section
 * fills from the API. The list is served by a stubbed `fetch` rather than a
 * route interception, so the pictures can be taken without a server.
 *
 * Switches, all in the query string:
 *   state=some|first|one   some: work in every group; first: no computer is
 *                          doing anything; one: a single running task
 *   page=watch             the watch screen instead of the empty pane
 *   screen=terminal|none   whether the watched task has a screen yet
 *   offline=1              the computer is not reporting right now
 *   theme=<id>             a built-in theme; the product default when absent
 */

const NOW = Date.parse('2026-11-05T12:00:00.000Z')
const minutesAgo = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString()

const STUDIO = '11111111-0000-4000-8000-000000000001'
const MAXIS = '11111111-0000-4000-8000-000000000002'
const THINKPAD = '11111111-0000-4000-8000-000000000003'
const ORG = '22222222-0000-4000-8000-000000000001'

const ALL = [
  { agent: 'claude', executorId: STUDIO, executorLabel: 'Studio Mac', root: 'nessie', sessionId: 'cccc0001-0000-4000-8000-000000000001',
    shared: false, status: 'waiting_for_input', title: 'Rename the board column menu', totalCostUsd: 1.42,
    turn: 6, updatedAt: minutesAgo(1) },
  { agent: 'codex', executorId: MAXIS, executorLabel: 'Maxis', root: 'nessie', sessionId: 'cccc0002-0000-4000-8000-000000000002',
    shared: true, status: 'working', title: 'Windows installer signing run', totalCostUsd: 0.18,
    turn: 2, updatedAt: minutesAgo(3) },
  { agent: 'claude', executorId: STUDIO, executorLabel: 'Studio Mac', root: 'salesnerd', sessionId: 'cccc0003-0000-4000-8000-000000000003',
    shared: false, status: 'starting', title: 'Tender ingest retry budget', totalCostUsd: 0, turn: 0,
    updatedAt: minutesAgo(4) },
  { agent: 'terminal', executorId: MAXIS, executorLabel: 'Maxis', root: 'nessie', sessionId: 'cccc0004-0000-4000-8000-000000000004',
    shared: true, status: 'unknown', title: 'pnpm dev', totalCostUsd: 0, turn: 0, updatedAt: minutesAgo(140) },
  { agent: 'codex', executorId: STUDIO, executorLabel: 'Studio Mac', root: 'nessie', sessionId: 'cccc0005-0000-4000-8000-000000000005',
    origin: 'external' as const, shared: false, status: 'unknown', title: 'Look at the flaky presence test',
    totalCostUsd: 0, turn: 0, updatedAt: minutesAgo(60 * 26) },
  { agent: 'claude', executorId: MAXIS, executorLabel: 'Maxis', root: 'nessie', sessionId: 'cccc0006-0000-4000-8000-000000000006',
    shared: true, status: 'failed', reason: 'host_lost', title: 'Upgrade the Prisma client',
    totalCostUsd: 3.05, turn: 11, updatedAt: minutesAgo(60 * 5) },
  { agent: 'claude', executorId: STUDIO, executorLabel: 'Studio Mac', root: 'nessie', sessionId: 'cccc0007-0000-4000-8000-000000000007',
    shared: false, status: 'closed', title: 'Email signature merge fields', totalCostUsd: 0.91, turn: 4,
    updatedAt: minutesAgo(60 * 9) },
]

/**
 * The computers the column lists, each answering a different amount about
 * itself: a Mac with Apple's shared-memory graphics, a Windows box with an
 * NVIDIA card, a laptop that is not answering at all.
 */
const COMPUTERS = [
  { id: STUDIO, label: 'Studio Mac', status: 'online', scope: { kind: 'private', organizationId: ORG },
    profiles: ['coding_session'], authorizationRevision: 1, viewerAccess: { kind: 'owner' },
    createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z',
    machineStats: { observedAt: minutesAgo(0), stats: {
      cpu: { cores: 12, load: 0.42, loadAverage: [3.1, 2.4, 1.9] },
      disk: { usedBytes: 780_000_000_000, totalBytes: 1_000_000_000_000 },
      gpus: [{ name: 'Apple M3 Max', load: 0.18, memoryUsedBytes: 6_400_000_000 }],
      memory: { usedBytes: 41_000_000_000, totalBytes: 64_000_000_000 },
      sampledAt: minutesAgo(0), uptimeSeconds: 420_000,
    } } },
  { id: MAXIS, label: 'Maxis', status: 'online', scope: { kind: 'organization', organizationId: ORG },
    profiles: ['coding_session'], authorizationRevision: 1, sharedWithTeam: true,
    viewerAccess: { kind: 'team' },
    createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z',
    machineStats: { observedAt: minutesAgo(0), stats: {
      cpu: { cores: 32, load: 0.91 },
      disk: { usedBytes: 2_100_000_000_000, totalBytes: 4_000_000_000_000 },
      gpus: [{ name: 'NVIDIA GeForce RTX 4090', load: 0.88,
        memoryUsedBytes: 19_300_000_000, memoryTotalBytes: 25_700_000_000 }],
      memory: { usedBytes: 92_000_000_000, totalBytes: 128_000_000_000 },
      sampledAt: minutesAgo(0), uptimeSeconds: 96_000,
    } } },
  { id: THINKPAD, label: 'Ondrej’s ThinkPad', status: 'offline', viewerAccess: { kind: 'owner' },
    scope: { kind: 'private', organizationId: ORG }, profiles: ['coding_session'], authorizationRevision: 1,
    createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z' },
]

const SCREEN = [
  '\u001b[1mStudio Mac\u001b[0m — nessie',
  '',
  '> Rename the board column menu',
  '',
  '  Read  admin/src/components/features/boards/BoardColumnMenu.tsx',
  '  Edit  admin/src/components/features/boards/BoardColumnMenu.tsx',
  '  Bash  pnpm --filter @nessie/admin lint',
  '',
  'The menu now says “Rename column”. Shall I run the focused gate as well?',
  '',
].join('\r\n')

const params = new URLSearchParams(window.location.search)
const state = params.get('state') ?? 'some'
const watched = ALL[0]!
/** Which Dev address the pictures are taken at. */
const entry = params.get('page') === 'watch'
  ? `/dev/${STUDIO}/${watched.sessionId}` : '/dev'
const tasks = state === 'first' ? [] : state === 'one' ? ALL.slice(0, 1) : ALL

/**
 * One stubbed answer per read the section makes. Anything else is refused
 * loudly rather than silently returning nothing, so a missing stub shows up
 * in the picture instead of reading as "there is none".
 */
const answer = (url: string): unknown => {
  // `/api/executor-sessions` is not `/api/executors`: check the longer one first.
  if (url.startsWith('/api/executor-sessions')) {
    return { data: tasks, meta: { hasMore: state === 'some', nextCursor: null, prevCursor: null, total: tasks.length } }
  }
  if (url.includes('/coding-sessions/') && url.endsWith('/view')) {
    return { data: {
      canShare: true,
      online: params.get('offline') !== '1',
      screen: params.get('screen') === 'none' ? null
        : { ansi: SCREEN, capturedAt: minutesAgo(0), cols: 120, kind: 'terminal', rows: 36 },
      session: { agent: watched.agent, root: watched.root, sessionId: watched.sessionId, status: watched.status,
        title: watched.title, totalCostUsd: watched.totalCostUsd, turn: watched.turn,
        updatedAt: watched.updatedAt },
    } }
  }
  if (url.startsWith('/api/executors')) return { data: state === 'first' ? [] : COMPUTERS }
  if (url.includes('/access')) return { data: { canManage: false, executorId: STUDIO } }
  throw new Error(`Dev fixture has no answer for ${url}`)
}

window.fetch = ((input: RequestInfo | URL) => {
  // The client may resolve a relative path against the page's own origin, so
  // match on the address alone rather than on whatever form it arrives in.
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  const { pathname, search } = new URL(raw, window.location.origin)
  return Promise.resolve(new Response(JSON.stringify(answer(pathname + search)), {
    headers: { 'content-type': 'application/json' }, status: 200,
  }))
}) as typeof window.fetch

const Fixture = () => {
  // The column is told where the section is standing, exactly as the shell
  // tells it; inside the fixture that is the memory router's own location.
  const { pathname } = useLocation()
  // A phone shows one of the two, as the real shell does: the column is the
  // section's root screen there, and a watched task is pushed over it.
  const watching = pathname !== '/dev'
  return (
    <div className="flex min-h-screen flex-col bg-[color:var(--bg)] text-[color:var(--tx)] md:flex-row">
      <div className={`${watching ? 'hidden md:block' : 'block'} w-full shrink-0 md:w-72 md:min-h-screen md:self-stretch`}>
        <DevSidebarNav pathname={pathname} />
      </div>
      <main className={`${watching ? 'flex' : 'hidden md:flex'} min-h-screen min-w-0 flex-1 flex-col`}>
        <Routes>
          <Route element={<DevSessionPage />} path="/dev/:executorId/:sessionId" />
          <Route element={<DevHomePage />} path="*" />
        </Routes>
      </main>
    </div>
  )
}

const client = createApiClient({ baseUrl: '', token: 'dev-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Dev fixture root is missing.')
document.documentElement.dataset.theme = params.get('theme') ?? 'nessie'
void initializeLocalization().then(() => {
  createRoot(root).render(
    <QueryClientProvider client={queries}>
      <ApiClientProvider client={client}>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route element={<Fixture />} path="*" />
          </Routes>
        </MemoryRouter>
      </ApiClientProvider>
    </QueryClientProvider>,
  )
})
