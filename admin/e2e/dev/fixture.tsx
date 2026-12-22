import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import {
  summarizePendingRequests, NativeSessionCatalogRowSchema,
  type DevMachine, type ExecutorCodingSessionStatus, type ExecutorSessionRequest,
} from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'

import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { PhoneNavigationProvider } from '../../src/layouts/admin-shell/PhoneNavigationProvider'
import { ShellStateProvider } from '../../src/providers/ShellStateContext'
import { DevBuildPage } from '../../src/pages/DevBuildPage'
import { answerBuilds, question } from './builds-fixture'
import { DevBuilderellaPage } from '../../src/pages/DevBuilderellaPage'
import { builderellaFixture } from './builderella-fixture'
import { DevCiPage } from '../../src/pages/DevCiPage'
import { DevComputerPage } from '../../src/pages/DevComputerPage'
import { answerGithubCi } from './ci-fixture'
import { MONITORS } from './monitors'
import { dashboardFixture } from './dashboard-fixture'
import { DevMachinesPage } from '../../src/pages/DevMachinesPage'
import { DevSessionLogPage } from '../../src/pages/DevSessionLogPage'
import { DevTicketPage } from '../../src/pages/DevTicketPage'
import { DevWorkDoorwayPage, DevWorkPage } from '../../src/pages/DevWorkPage'
import { DevSessionPage } from '../../src/pages/DevSessionPage'
import { DevSidebarNav } from '../../src/layouts/admin-shell/DevSidebarNav'
import { initializeLocalization } from '../../src/i18n/i18n'
import { DevSessionNotifier } from '../../src/components/features/dev/DevSessionNotificationBridge'
import { useExecutorRealtime } from '../../src/facades/executors/realtime'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { dropActivitySockets, emitSessionChange, installFakeActivitySocket } from './live'
import { REQUESTS, settle } from './requests'
import { AttentionSession, answerAttention, attention, BellBar } from './attention'
import { NotificationsPage } from '../../src/pages/settings/NotificationsPage'
import { computerCacheResponse, installComputerCache } from './computer-cache'
import { OverlayLayerProvider } from '../../src/navigation/overlay-layer'
import { answerSessionStart, STARTED_SESSION } from './session-starts'
import { activateTeamContent, readTeamContentContext } from '../../src/lib/team-content-context'
import { createDevWorkAnswers } from './work-answers'
import { devMachines } from './work-data'
import '../../src/styles.css'
import '../../src/providers/notifications.css'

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
 *   requests=<scenario>    what the watched session asks its owner (./requests.ts);
 *                          implies conversation=managed unless one is named
 *   state=pending          sessions in the column waiting on approvals, a
 *                          question and a client Nessie cannot answer for
 *   live=1                 the activity socket is a stub a test drives through
 *                          `window.devFixture.emit` and `drop`, with the shell's toasts
 *   refuse=<code>          Nessie refuses an answer with this error code, and the
 *                          session changes as that refusal says it has
 *   bell=1                 the alerts bell above the screens, with a row for
 *                          each reason a session rings its owner (./attention.tsx)
 *   page=notifications     the notification settings page instead of Dev
 *   page=work|machines     the phone's Work doorway, or Machines
 *   page=dashboard         Machines › Live load, the fleet monitor
 *   page=computer          a computer's page; `computer=<id>` names which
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
 * The computers the column lists: two answering, one not. How hard each is
 * working is the executor's to report and does not travel yet, so the rows
 * say what they can — the work on them, or why they can take none.
 */
const COMPUTERS = [
  { id: STUDIO, label: 'Studio Mac', status: 'online', scope: { kind: 'private', organizationId: ORG },
    profiles: ['coding_session'], authorizationRevision: 1, viewerAccess: { kind: 'owner' },
    createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z', },
  { id: MAXIS, label: 'Maxis', status: 'online', scope: { kind: 'organization', organizationId: ORG },
    profiles: ['coding_session'], authorizationRevision: 1, sharedWithTeam: true,
    viewerAccess: { kind: 'team' },
    createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z', },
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
const dashboard = ['full', 'providers'].includes(params.get('dashboard') ?? '')
  ? dashboardFixture(COMPUTERS, MONITORS, params.get('dashboard') === 'providers') : null
const state = params.get('state') ?? 'some'
const mode = params.get('conversation') ?? (params.get('requests') ? 'managed' : null)
const native = ['queue', 'push', 'unsupported'].includes(mode ?? '')
const watched = { ...ALL[0]!, ...(mode === 'queue' ? { agent: 'codex' } : {}),
  ...(native ? { origin: 'external' as const, turn: undefined, totalCostUsd: undefined,
    status: mode === 'push' ? 'waiting_for_input' : 'unknown' } : {}) }
/** Which Dev address the pictures are taken at. */
const ENTRIES: Record<string, string> = {
  builderella: '/dev/builderella', ci: '/dev/failing-ci', computer: `/dev/computers/${params.get('computer') ?? STUDIO}`, dashboard: '/dev/machines',
  builds: '/dev/machines', machines: '/dev/machines', notifications: '/settings/notifications', watch: `/dev/${STUDIO}/${watched.sessionId}`,
  work: '/dev/work',
}
const entry = ENTRIES[params.get('page') ?? ''] ?? '/dev'
const entrySearch = new URLSearchParams()
if (params.get('page') === 'builds') entrySearch.set('view', 'builds')
if (params.get('page') === 'dashboard') entrySearch.set('view', 'monitor')
if (params.has('layout')) entrySearch.set('layout', params.get('layout')!)
if (params.get('page') === 'watch' && params.has('detailSource')) entrySearch.set('source', params.get('detailSource')!)
const listed = ALL.map((row) => row.sessionId === watched.sessionId ? watched : row)
const viewedSession = (url: string) => {
  const sessionId = url.split('/')[6]
  return listed.find(row => row.sessionId === sessionId) ?? (sessionId === STARTED_SESSION
    ? { ...watched, agent: 'codex', sessionId: STARTED_SESSION, title: 'Fix the failing pricing test' } : watched)
}

/**
 * What each session asks, as its computer last reported. The list's `pending`
 * and the page's cards are both read from here, and an answer the computer
 * accepts settles its request here — as the executor would.
 */
const asked = new Map<string, ExecutorSessionRequest[]>([[watched.sessionId, REQUESTS[params.get('requests') ?? ''] ?? []]])
if (state === 'pending') {
  asked.set(ALL[0]!.sessionId, REQUESTS.two!)
  asked.set(ALL[2]!.sessionId, REQUESTS.question!)
  asked.set(ALL[4]!.sessionId, REQUESTS.elsewhere!)
}
const statuses = new Map<string, string>()
const rowOf = <Row extends { sessionId: string; status: string }>(row: Row) => {
  const pending = summarizePendingRequests(asked.get(row.sessionId) ?? [])
  return { ...row, status: statuses.get(row.sessionId) ?? row.status, ...(pending ? { pending } : {}) }
}
const tasks = () => (state === 'first' ? [] : state === 'one' ? listed.slice(0, 1) : listed).map(rowOf)

/** Whether the watched computer answers; a refusal for being offline turns it off. */
let online = params.get('offline') !== '1'

/**
 * What a test reads back and drives: what was sent, how often the list and
 * the session were read, a live change, a dropped socket.
 */
const answers = new Map<string, { requestId: string; sessionId: string }>()
const fixture = {
  attention,
  delivered: [] as { id: string; kind: string; message?: string; answer?: { secret?: string } }[],
  listReads: 0,
  viewReads: 0,
  monitorReads: 0,
  monitorError: 0,
  /**
   * The computer reports a change: what the session now asks, its status, or
   * both. `quiet` changes the session without telling the socket, as a change
   * made while the tab was not connected.
   */
  emit: (sessionId: string, change: { requests?: string; status?: ExecutorCodingSessionStatus }, quiet = false) => {
    const row = listed.find((candidate) => candidate.sessionId === sessionId)
    if (!row) throw new Error(`Dev fixture has no session ${sessionId}`)
    if (change.requests !== undefined) asked.set(sessionId, REQUESTS[change.requests] ?? [])
    if (change.status) statuses.set(sessionId, change.status)
    const current = rowOf(row)
    if (quiet) return
    emitSessionChange({
      executorId: row.executorId, pending: current.pending ?? null, sessionId,
      status: current.status as ExecutorCodingSessionStatus, updatedAt: new Date().toISOString(),
    })
  },
  /** The activity socket drops; the shell reconnects on its own ladder. */
  drop: dropActivitySockets,
  /** The watched computer answers again. */
  reconnectComputer: () => { online = true },
}
Object.assign(window, { devFixture: fixture })

/**
 * Nessie's refusal of an answer, as the actions route sends it, and what the
 * refusal says about the session, so the page that reads it again finds it so.
 */
const refuse = (code: string, sessionId: string, requestId: string): Response => {
  const change = (patch: (request: ExecutorSessionRequest) => ExecutorSessionRequest) =>
    asked.set(sessionId, (asked.get(sessionId) ?? []).map((request) =>
      request.id === requestId ? patch(request) : request))
  if (code === 'EXECUTOR_SESSION_REQUEST_NOT_PENDING') {
    change((request) => ({ ...request, reason: 'answered_elsewhere', status: 'answered' }))
  }
  if (code === 'EXECUTOR_SESSION_REQUEST_NOT_ANSWERABLE') {
    change((request) => ({ ...request, answerable: false, decisions: undefined }))
  }
  if (code === 'EXECUTOR_STATE_TRANSITION_INVALID') online = false
  return new Response(JSON.stringify({ error: { code, message: 'Refused by the Dev fixture' } }), {
    headers: { 'content-type': 'application/json' }, status: code === 'EXECUTOR_SESSION_ANSWER_INVALID' ? 400 : 409,
  })
}

/** The computers the reader can reach, as the inventory read answers them. */
const inventory = () => {
  const computers = params.get('inventory') === 'changed'
    ? [...COMPUTERS.filter((row) => row.id !== STUDIO).map((row) => row.id === MAXIS
      ? { ...row, label: 'Maxis renamed', status: 'offline' } : row),
    { ...COMPUTERS[0]!, id: '11111111-0000-4000-8000-000000000004', label: 'Build Mac' }]
    : dashboard?.computers ?? COMPUTERS
  return state === 'first' ? [] : computers.map((computer) =>
    computer.id === STUDIO && !online ? { ...computer, status: 'offline' } : computer)
}

/**
 * Machines › Capacity lists the same computers the inventory does, each
 * dressed in the work-data machine of the same name (or, for a computer it
 * does not have, one that is answering or one that is not), so a row opens a
 * computer whose readings the fixture has. Kept per id, so a write sticks.
 */
const OFFLINE_MACHINE = devMachines.machines.find((machine) => machine.status === 'offline')!
const TEAM_MACHINE = devMachines.machines.find((machine) => machine.settings.kind === 'team' && machine.status === 'online')!
const dressed = new Map<string, DevMachine>()
const machinesFor = (computers: readonly { id: string; label: string; status: string }[]): DevMachine[] =>
  computers.map((computer) => {
    const template = devMachines.machines.find((machine) => machine.label === computer.label) ?? TEAM_MACHINE
    const offline = computer.status !== 'online' && computer.status !== 'draining'
    const machine = dressed.get(computer.id) ?? structuredClone({ ...template,
      ...(offline ? { load: OFFLINE_MACHINE.load, now: OFFLINE_MACHINE.now } : {}) })
    Object.assign(machine, { id: computer.id, label: computer.label, status: offline ? 'offline' : 'online' })
    dressed.set(computer.id, machine)
    return machine
  })
const devAnswer = createDevWorkAnswers({
  empty: () => state === 'first', machines: () => machinesFor(inventory()), noT3: params.get('t3') === 'none',
  // These screens show what Codex, Claude and terminals report, which is off unless UOA turns it on.
  otherSessions: params.get('other') !== 'off',
})

/**
 * One stubbed answer per read the section makes. Anything else is refused
 * loudly rather than silently returning nothing, so a missing stub shows up
 * in the picture instead of reading as "there is none".
 */
const answer = (url: string, init?: RequestInit): unknown => {
  const builds = answerBuilds(url, init, params)
  if (builds !== undefined) return builds
  const githubCi = answerGithubCi(url, init)
  if (githubCi !== undefined) return githubCi
  const attentionAnswer = answerAttention(url, init)
  if (attentionAnswer !== undefined) return attentionAnswer
  const startAnswer = answerSessionStart(url, init)
  if (startAnswer !== undefined) return startAnswer
  const devWork = devAnswer(url, init)
  if (devWork !== undefined) return devWork
  if (url.includes('/actions')) {
    const sessionId = url.split('/')[6] ?? ''
    const body = init?.body ? JSON.parse(String(init.body)) as typeof fixture.delivered[number] & {
      answer?: { requestId: string; secret?: string }
    } : null
    const refusal = params.get('refuse')
    if (body?.answer && refusal) return refuse(refusal, sessionId, body.answer.requestId)
    if (body) {
      if (!fixture.delivered.some((item) => item.id === body.id)) fixture.delivered.push(body)
      if (body.answer) answers.set(body.id, { requestId: body.answer.requestId, sessionId })
      return { data: { id: body.id, state: 'pending', code: null } }
    }
    const id = url.split('/').at(-1) ?? ''
    const delivery = params.get('delivery') ?? 'accepted'
    const answered = answers.get(id)
    if (answered && delivery === 'accepted') {
      answers.delete(id)
      asked.set(answered.sessionId, (asked.get(answered.sessionId) ?? []).map((request) =>
        request.id === answered.requestId ? settle(request) : request))
      if (params.get('live') === '1') fixture.emit(answered.sessionId, {})
    }
    return { data: { id, state: delivery, code: delivery === 'failed' ? 'request_not_pending' : 'input_queued' } }
  }
  // `/api/v1/executors/executor-sessions` is not `/api/v1/executors`: check the longer one first.
  if (url.startsWith('/api/v1/executors/executor-sessions/catalog')) {
    fixture.listReads += 1
    const query = new URL(url, window.location.origin).searchParams
    const source = query.get('source') ?? 'all'
    const pageSource = query.get('pageSource')
    const selected = pageSource ? [pageSource] : source === 'all' ? ['t3', 'codex', 'claude', 'terminal'] : [source]
    return { data: { sections: selected.map(application => {
      if (application === 't3') return { source: 't3', availability: 'unavailable', reason: 'required_retained_read_producers' }
      const rows = tasks().filter(row => row.agent === application
        && (!query.get('executorId') || row.executorId === query.get('executorId')))
        .map(row => NativeSessionCatalogRowSchema.strip().parse({ ...row, source: application }))
      const more = params.get('pages') === '2' && !query.has('cursor') && rows.length > 1
      return { source: application, availability: 'reported',
        rows: more ? rows.slice(0, 1) : query.has('cursor') ? rows.slice(1) : rows,
        nextCursor: more ? `fixture-${application}` : null }
    }) } }
  }
  if (url.startsWith('/api/v1/executors/executor-sessions')) {
    fixture.listReads += 1
    const rows = tasks()
    const more = params.get('pages') === '2' && !url.includes('cursor=')
    return { data: params.get('pages') === '2' ? more ? rows.slice(0, 3) : rows.slice(3) : rows,
      meta: { hasMore: more, nextCursor: more ? 'saved' : null, prevCursor: null, total: rows.length } }
  }
  if (url.includes('/coding-sessions/') && url.split('?')[0]!.endsWith('/detail')) {
    const viewed = viewedSession(url)
    return { data: { state: 'native', identity: {
      executorId: viewed.executorId, sessionId: viewed.sessionId, source: viewed.agent,
    } } }
  }
  if (url.includes('/coding-sessions/') && url.split('?')[0]!.endsWith('/view')) {
    // The watched session is the one the switches describe; any other is a
    // plain managed conversation, as a toast's Open session lands on.
    fixture.viewReads += 1
    const viewed = viewedSession(url)
    const own = viewed === watched
    const viewMode = own ? mode : 'managed'
    const live = rowOf(viewed)
    return { data: {
      executorLabel: viewed.executorLabel, canShare: !native && viewMode !== 'readonly', canInteract: viewMode !== 'readonly',
      conversation: viewMode && viewMode !== 'none' ? {
        requests: asked.get(viewed.sessionId) ?? [],
        capturedAt: new Date().toISOString(), truncated: own && params.get('history') === 'truncated',
        sendMode: viewMode === 'readonly' || viewMode === 'unsupported'
          ? null : viewMode, canInterrupt: viewMode === 'managed' && params.get('working') === '1',
        messages: [{ id: 'm1', role: 'user', at: null, parts: [{ kind: 'text', text: 'Rename the board column menu.' }] },
          { id: 'm2', role: 'assistant', at: null, parts: [{ kind: 'text',
            text: 'I changed the menu label to **Rename column**. The focused checks pass.' },
            { kind: 'tool_call', name: 'Edit', text: 'BoardColumnMenu.tsx' }] }],
      } : null,
      online,
      screen: params.get('screen') === 'none' ? null
        : { ansi: SCREEN, capturedAt: minutesAgo(0), cols: 120, kind: 'terminal', rows: 36 },
      session: { ...(own && native ? { origin: 'external' } : {}), agent: viewed.agent, root: viewed.root,
        sessionId: viewed.sessionId, status: params.get('working') === '1' ? 'working' : live.status,
        title: viewed.title, totalCostUsd: viewed.totalCostUsd, turn: viewed.turn, updatedAt: viewed.updatedAt,
        ...(live.pending ? { pending: live.pending } : {}) },
    } }
  }
  if (url.includes('/monitor')) {
    fixture.monitorReads++
    if (fixture.monitorError) return new Response(JSON.stringify({ error: {
      code: 'FIXTURE_MONITOR_ERROR', message: 'Computer readings unavailable',
    } }), { status: fixture.monitorError, headers: { 'content-type': 'application/json' } })
    const id = url.split('/')[4] ?? ''
    const source = (dashboard?.monitors ?? MONITORS)[id]
    const snapshot = source ? structuredClone(source) : null
    if (snapshot && id === THINKPAD && !dashboard) {
      snapshot.capturedAt = new Date(Date.now() - 120_000).toISOString()
      snapshot.os = 'windows'
    }
    if (snapshot?.ci && params.get('ci') === 'clear') snapshot.ci.pullRequests = []
    if (snapshot?.ci && params.get('ci') === 'truncated') snapshot.ci.truncated = true
    if (snapshot?.ci && ['signed_out', 'unavailable'].includes(params.get('ci') ?? '') && id === STUDIO) {
      snapshot.ci.status = params.get('ci') as 'signed_out' | 'unavailable'
      snapshot.ci.pullRequests = []
    }
    if (snapshot?.ci && params.get('ci') === 'signed_out') snapshot.ci.pullRequests = []
    if (snapshot && params.get('accounts') === 'incomplete') snapshot.subscriptionsIncomplete = true
    if (snapshot && params.get('providerFailure')) snapshot.subscriptions = snapshot.subscriptions.map(subscription =>
      subscription.provider === params.get('providerFailure') ? { ...subscription, windows: [], status: 'signed_out' } : subscription)
    if (snapshot && params.get('accounts') === 'missing') snapshot.subscriptions = [
      { provider: 'claude', status: 'signed_out', account: null, plan: null, checkedAt: new Date().toISOString(), windows: [] },
      { provider: 'codex', status: 'not_installed', account: null, plan: null, checkedAt: new Date().toISOString(), windows: [] },
    ]
    if (snapshot && params.get('accounts') === 'unavailable') snapshot.subscriptions = [
      { provider: 'claude', status: 'unavailable', account: 'owner@example.test', plan: 'Claude Ultra',
        checkedAt: new Date().toISOString(), windows: [] },
      { provider: 'codex', status: 'unsupported', account: null, plan: null, checkedAt: new Date().toISOString(), windows: [] },
    ]
    if (snapshot && params.get('readings') === 'stale') {
      snapshot.capturedAt = new Date(Date.now() - 120_000).toISOString()
      snapshot.history = snapshot.history.map((entry) => ({
        ...entry, at: new Date(Date.parse(entry.at) - 120_000).toISOString(),
      }))
      snapshot.gpu = null
    }
    return { data: { online: id !== THINKPAD, stale: id === THINKPAD || params.get('readings') === 'stale',
      subscriptionsVisible: params.get('accounts') !== 'readonly',
      snapshot: params.get('readings') === 'none' ? null : snapshot } }
  }
  if (url.includes('/access')) return { data: { canManage: false, executorId: STUDIO } }
  if (url.startsWith('/api/v1/executors')) {
    if (params.get('inventory') === 'unavailable') return new Response(JSON.stringify({
      error: { code: 'UNAVAILABLE', message: 'Fixture inventory is temporarily unavailable' },
    }), { status: 503, headers: { 'content-type': 'application/json' } })
    return { data: inventory() }
  }
  throw new Error(`Dev fixture has no answer for ${url}`)
}

const loading = params.get('loading')
const heldReads: (() => void)[] = []
Object.assign(window, { releaseDevReads: () => { heldReads.splice(0).forEach(release => release()) } })
let holdingReads = Boolean(loading)
const holdRead = async (response: Promise<Response>, pathname: string): Promise<Response> => {
  const matches = loading === 'inventory' ? pathname === '/api/v1/executors'
    : loading === 'github-ci-connection' ? pathname === '/api/v1/executors/dev/github-ci/connection'
      : loading === 'github-ci-report' ? pathname === '/api/v1/executors/dev/github-ci/pull-requests'
        : pathname.endsWith('/monitor')
  if (holdingReads && matches) {
    await new Promise<void>(resolve => { heldReads.push(() => { holdingReads = false; resolve() }) })
  }
  return response
}

const monitorFetch = window.fetch.bind(window)
window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  // The client may resolve a relative path against the page's own origin, so
  // match on the address alone rather than on whatever form it arrives in.
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  const { pathname, search } = new URL(raw, window.location.origin)
  if (pathname.startsWith('/__nessie_locales/') || pathname.startsWith('/assets/')) return monitorFetch(input, init)
  if (params.get('liveMonitor') === '1' && (pathname === '/api/v1/executors' || pathname.endsWith('/monitor'))) {
    return monitorFetch(input, init)
  }
  // The live computer's Capacity row is dressed from the real inventory.
  if (params.get('liveMonitor') === '1' && pathname === '/api/v1/executors/dev/machines') {
    return monitorFetch('/api/v1/executors', { headers: init?.headers }).then(async (response) => {
      const { data } = await response.json() as { data: { id: string; label: string; status: string }[] }
      return new Response(JSON.stringify({ data: { machines: machinesFor(data) } }),
        { headers: { 'content-type': 'application/json' }, status: 200 })
    })
  }
  if (pathname.startsWith('/api/v1/executors/dev/builderella')) return builderellaFixture(params, init)
  const result = answer(pathname + search, init)
  const response = result instanceof Response ? result : new Response(JSON.stringify(result), {
    headers: { 'content-type': 'application/json' }, status: 200,
  })
  return holdRead(computerCacheResponse(response, pathname === '/api/v1/executors' && params.get('cache') === 'hold'), pathname)
}) as typeof window.fetch

const noAction = () => undefined
const monitorLayer = () => document.querySelector<HTMLElement>('main')
const FIXTURE_USER = '33333333-0000-4000-8000-000000000001'
if (!readTeamContentContext().key) activateTeamContent({
  apiOrigin: window.location.origin, userId: FIXTURE_USER, organizationId: ORG,
  teamId: `dev-fixture:${window.location.search}`,
})

/** The shell's live wiring for Dev — its executor subscription and its toasts — over the stub socket. */
const LiveUpdates = () => {
  useExecutorRealtime('dev-fixture', ORG, FIXTURE_USER)
  return <DevSessionNotifier focusModeEnabled={false} organizationId={ORG} token="dev-fixture" userId={FIXTURE_USER} />
}

const Fixture = () => {
  // The column is told where the section is standing, exactly as the shell
  // tells it; inside the fixture that is the memory router's own location.
  const { pathname, search } = useLocation()
  // A phone shows one of the two, as the real shell does: the column is the
  // section's root screen there, and a watched task is pushed over it.
  const watching = pathname !== '/dev'
  const ciPage = pathname === '/dev/failing-ci'
  // A page that is one centred doorway needs the shell's fixed height to centre in.
  const fixed = ciPage || pathname === '/dev/builderella' || pathname.startsWith('/dev/builds/') || (state === 'first' && ['/dev', '/dev/work', '/dev/machines'].includes(pathname))
  return (
    <div className={`flex flex-col bg-[color:var(--bg)] text-[color:var(--tx)] md:flex-row ${fixed
      ? 'h-dvh overflow-hidden' : 'min-h-screen'}`}>
      <div className={`${watching ? 'hidden md:block' : 'block'} w-full shrink-0 md:w-72 md:min-h-screen md:self-stretch`}>
        <DevSidebarNav pathname={pathname} />
      </div>
      <main data-fixture-path={pathname} data-fixture-search={search} className={`${watching ? 'flex' : 'hidden md:flex'} ${fixed ? 'min-h-0' : 'min-h-screen'} min-w-0 flex-1 flex-col`}>
        <Routes>
          <Route element={<OverlayLayerProvider element={monitorLayer}><DevBuilderellaPage /></OverlayLayerProvider>} path="/dev/builderella" />
          <Route element={<OverlayLayerProvider element={monitorLayer}><DevCiPage /></OverlayLayerProvider>} path="/dev/failing-ci" />
          <Route element={<OverlayLayerProvider element={monitorLayer}><DevMachinesPage /></OverlayLayerProvider>}
            path="/dev/machines" />
          <Route element={<DevWorkDoorwayPage />} path="/dev/work" />
          <Route element={<DevTicketPage />} path="/dev/work/:taskId" />
          <Route element={<DevSessionLogPage />} path="/dev/work/:taskId/sessions/:sessionId" />
          <Route element={<OverlayLayerProvider element={monitorLayer}><DevComputerPage /></OverlayLayerProvider>}
            path="/dev/computers/:executorId" />
          <Route element={<OverlayLayerProvider element={monitorLayer}><DevBuildPage /></OverlayLayerProvider>}
            path="/dev/builds/:buildId" />
          <Route element={<div data-testid="build-question"><p>{question}</p></div>} path="/channels/:channelId/threads/:threadId" />
          <Route element={<DevSessionPage />} path="/dev/:executorId/:sessionId" />
          <Route element={<DevWorkPage />} path="*" />
        </Routes>
      </main>
    </div>
  )
}

if (params.get('live') === '1') installFakeActivitySocket()
const client = createApiClient({ baseUrl: '', token: 'dev-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
installComputerCache(queries, params)
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Dev fixture root is missing.')
document.documentElement.dataset.theme = params.get('theme') ?? 'nessie'
void initializeLocalization().then(() => {
  createRoot(root).render(
    <QueryClientProvider client={queries}>
      <ApiClientProvider client={client}>
        <MemoryRouter initialEntries={[{ pathname: entry, search: entrySearch.toString() }]}>
          <LocalBackProvider><ShellStateProvider value={{
            openDrawer: noAction, onLogout: noAction, onCreateAgent: noAction,
            onCreateChannel: noAction, onSelectAgent: noAction,
            shellItems: { items: [], handlers: {} }, rootItemsEnabled: false,
            teamLabel: 'Fixture', controls: { team: null, account: null },
          }}><PhoneNavigationProvider>
          <ToastProvider><AttentionSession>
            {params.get('live') === '1' ? <LiveUpdates /> : null}
            {params.get('bell') === '1' ? <BellBar /> : null}
            <Routes>
              <Route element={<NotificationsPage />} path="/settings/notifications" />
              <Route element={<Fixture />} path="*" />
            </Routes>
          </AttentionSession></ToastProvider>
          </PhoneNavigationProvider></ShellStateProvider></LocalBackProvider>
        </MemoryRouter>
      </ApiClientProvider>
    </QueryClientProvider>,
  )
})
