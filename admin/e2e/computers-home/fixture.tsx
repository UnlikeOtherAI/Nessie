import { requestUrl } from '../support/request-url'
import { AssistantFixtureProvider } from '../help-header/AssistantFixtureProvider'
import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, useLocation } from 'react-router-dom'
import {
  ADD_STEPS, AddComputerDialog, type AddConnection, type FoundComputer,
} from '../../src/components/features/executors/home/AddComputerDialog'
import { COMPUTER_DOWNLOADS } from '../../src/components/features/executors/home/computer-downloads'
import { ComputerOwnerConfirmation } from '../../src/components/features/executors/home/ComputerOwnerConfirmation'
import { ComputerPage } from '../../src/components/features/executors/home/ComputerPage'
import { useComputerAccessWords } from '../../src/components/features/executors/home/useComputersHomeData'
import { ComputersHome } from '../../src/components/features/executors/home/ComputersHome'
import type {
  ComputerAllowed, ComputerDetail, ComputerPageActions,
} from '../../src/components/features/executors/home/computer-page-model'
import type {
  ComputerOs, ComputerSummary, ComputersHomeData, ComputersShell, DownloadsManifest,
} from '../../src/components/features/executors/home/computers-home-model'
import type { UserRecord } from '../../src/lib/api-client'
import i18n, { initializeLocalization } from '../../src/i18n/i18n'
import { AdminSidebarNav } from '../../src/layouts/admin-shell/AdminSidebarNav'
import { ComputersPage, YourComputersPage } from '../../src/pages/ComputersPage'
import { createListAnswer } from './list-answers'
import '../../src/styles.css'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'

/**
 * The Computers screens over mock data, the same components the routed page
 * fills from the API. Switches, all in the query string:
 *   state=first|some      first: nothing of the reader's own (team machines stay)
 *   list=retry|empty      routed list, first request fails, then one row or none; personal=1 for Your computers
 *   help=0|1              help rail closed or open; absent, open on a wide screen only
 *   os=mac|windows|linux|none   the browser's own platform
 *   desktop=1             read inside Nessie Desktop on a Windows PC
 *   drafts=N              folder edits waiting for approval
 *   downloads=live        what is really published today (computer-downloads.ts);
 *                         absent, every channel as it will read once published
 *   add=1&step=installed|code|enter|testing|connected|share
 *        &connect=waiting|slow|online|cancelled&how=1&code=bad
 *        &hold=desktop|lookup|share   pause until resume-computer-setup (first sharing save fails)
 *   screen=computer&tab=overview|agents|people|sessions|activity&access=yours|team
 *        &owner=unconfirmed   the owner is asked to confirm a computer with no live owner proof
 *   theme=<id>            a built-in theme; the product default, nessie, when absent
 *   sharing=1             read/write the per-computer access controls through mocked API routes
 *   team=other            a second team for access-control isolation checks
 *   sidebar=wide          the 35vw sidebar that leaves a narrow desktop content pane
 */

const NOW = Date.parse('2026-10-06T12:00:00.000Z')
const minutesAgo = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString()
const TEAM = 'Product'
const TEAM_ID = 'bbbbbbbb-0000-4000-8000-000000000001'
const PEOPLE = ['Marek Novák', 'Jana Dvořáková', 'Tom Hale', 'Petra Černá']
const USERS: UserRecord[] = PEOPLE.map((name, index) => ({
  channelIds: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  displayName: name,
  email: `${name.toLowerCase().normalize('NFD').replace(/[^a-z ]/g, '').replace(/ /g, '.')}@example.com`,
  id: `aaaaaaaa-0000-4000-8000-00000000000${index + 1}`,
  role: 'member',
  updatedAt: '2026-01-01T00:00:00.000Z',
}))

const yours: ComputerSummary[] = [
  { access: { kind: 'yours' }, id: '11111111-0000-4000-8000-000000000001', lastSeenAt: minutesAgo(2), name: 'Studio Mac',
    os: 'macos', presence: 'online', running: 1 },
  { access: { kind: 'yours' }, id: 'thinkpad', lastSeenAt: minutesAgo(60 * 24 * 3), name: 'Ondrej’s ThinkPad',
    os: 'linux', presence: 'offline', running: 0 },
]
const sharedWithYou: ComputerSummary[] = [
  { access: { by: 'Marek Novák', kind: 'person' }, id: 'marek-pc', lastSeenAt: minutesAgo(11),
    name: 'Marek’s PC', os: 'windows', presence: 'online', running: 0 },
]
const team: ComputerSummary[] = [
  { access: { kind: 'team' }, id: 'build-server', lastSeenAt: minutesAgo(0),
    name: 'Build server', os: 'linux', presence: 'online', running: 3 },
  { access: { kind: 'project', name: 'Website relaunch' }, id: 'render-box', lastSeenAt: minutesAgo(60 * 30),
    name: 'Render box', os: 'windows', presence: 'paused', running: 0 },
]

const allowedOnStudioMac: ComputerAllowed = {
  apps: ['Claude Code', 'Kelpie'],
  folders: ['nessie', 'website', 'shared'],
  programs: ['git', 'pnpm', 'node', 'make'],
}

const CHECKOUT_SESSION = 'cccc0001-0000-4000-8000-000000000001'
const studioMac: ComputerDetail = {
  ...yours[0]!,
  os: 'macos',
  agents: ['CTO', 'Scout'],
  agentChoices: [
    { allowed: true, id: 'agent-cto', name: 'CTO', pausesWork: true, role: 'Engineering lead' },
    { allowed: true, id: 'agent-scout', name: 'Scout', pausesWork: false, role: 'Research' },
    { allowed: false, id: 'agent-release', name: 'Release bot', pausesWork: false, role: 'Builds and releases' },
    { allowed: false, id: 'agent-cfo', name: 'CFO', pausesWork: false, role: 'Finance' },
    { allowed: false, id: 'agent-pa', name: 'Personal Assistant', pausesWork: false, role: null },
  ],
  allowed: allowedOnStudioMac,
  canCloseSessions: true,
  canManage: true,
  condition: null,
  conditionDetail: null,
  drafts: [{ files: 7, id: 'draft-1', reviewedAt: minutesAgo(35) }],
  history: [
    { at: minutesAgo(4), channelId: 'channel-website', id: 'h1', state: 'stopped', work: 'coding' },
    { at: minutesAgo(35), channelId: null, id: 'h2', state: 'attention', work: 'files' },
    { at: minutesAgo(60 * 26), channelId: null, id: 'h3', state: 'failed', work: 'browser' },
  ],
  inUse: [{ agent: 'Scout', conversation: { href: '/channels/sales', label: '#sales' }, id: 'lease-1',
    person: 'Ondrej Rafaj', until: '14:30' }],
  lifecycle: ['pause', 'revoke', 'remove'],
  models: ['llama3.2', 'nomic-embed-text'],
  sessionsUnchecked: false,
  sessions: [
    { agent: 'CTO', canClose: true, canOpen: true, closing: false, existing: false, id: CHECKOUT_SESSION, program: 'Claude Code', reason: null,
      status: 'working', ticket: { author: 'Ondrej Rafaj', href: '/projects/website/board?task=t1', title: 'Checkout form validation' },
      title: 'Fix the checkout form validation', updatedAt: minutesAgo(1) },
    { agent: 'Scout', canClose: false, canOpen: true, closing: false, existing: false, id: 's2', program: 'Terminal', reason: null,
      status: 'done', ticket: null, title: 'Export last month’s invoices', updatedAt: minutesAgo(60 * 3) },
    { agent: null, canClose: false, canOpen: true, closing: false, existing: false, id: 's3', program: 'Codex', reason: null,
      status: 'failed', ticket: null, title: 'Upgrade dependencies', updatedAt: minutesAgo(60 * 28) },
  ],
  sharing: {
    candidates: {
      people: USERS.slice(1).map((user) => ({ id: user.id, name: user.displayName ?? i18n.t('unknownUser', { ns: 'common' }) })),
      projects: [{ id: 'project-mobile', name: 'Mobile app' }],
    },
    everyoneInTeam: false,
    owner: 'Ondrej Rafaj',
    people: [{ id: USERS[0]!.id, name: 'Marek Novák', role: 'use' }],
    projects: [{ id: 'project-website', name: 'Website relaunch' }],
  },
}

/** A colleague's machine the reader may use but not administer: what they are not shown stays null. */
const teamMachine: ComputerDetail = {
  ...studioMac,
  access: { kind: 'team' },
  agentChoices: null,
  agents: [],
  allowed: null,
  canCloseSessions: null,
  canManage: false,
  history: null,
  inUse: null,
  lifecycle: [],
  models: null,
  running: 0,
  sessions: studioMac.sessions.filter((session) => session.id !== CHECKOUT_SESSION)
    .map((session) => ({ ...session, agent: null, canClose: false })),
  sharing: null,
}

const noActions: ComputerPageActions = {
  onCloseSession: () => undefined, onEndUse: () => undefined, onLifecycle: () => undefined,
  onManageModels: () => undefined, onOpenSession: () => undefined, onRename: () => undefined,
  onReviewDraft: () => undefined, onSetAgent: () => undefined, onSetAgentPausesWork: () => undefined,
  onShare: () => undefined,
}

// Every channel as web/src/pages/executor-setup.tsx prints it, for pictures of
// the page once each is published; `downloads=live` draws what is published today.
const published: DownloadsManifest = {
  apt: [
    'sudo apt-get update',
    'sudo apt-get install -y curl ca-certificates',
    'sudo install -d -m 0755 /etc/apt/keyrings',
    'curl -fsSL https://packages.nessie.works/nessie-executor.asc | sudo tee /etc/apt/keyrings/nessie-executor.asc >/dev/null',
    'echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/nessie-executor.asc] https://packages.nessie.works/apt stable main" '
      + '| sudo tee /etc/apt/sources.list.d/nessie-executor.list >/dev/null',
    'sudo apt-get update',
    'sudo apt-get install nessie-executor',
  ],
  dnf: [
    'sudo curl -fsSL https://packages.nessie.works/nessie-executor.repo -o /etc/yum.repos.d/nessie-executor.repo',
    'sudo dnf install nessie-executor',
  ],
  homebrew: ['brew install unlikeotherai/tap/nessie-executor'],
  windows: { url: 'https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/releases/download/executor-edge/Nessie-Executor-Windows.msi' },
}

const OS_PARAM: Record<string, ComputerOs> = { linux: 'linux', mac: 'macos', windows: 'windows' }

const Fixture = () => {
  const location = useLocation()
  const params = new URLSearchParams(location.search)
  const hold = async (action: 'desktop' | 'lookup' | 'share') => {
    if (params.get('hold') !== action) return
    await new Promise<void>((resolve) => {
      window.addEventListener('resume-computer-setup', () => resolve(), { once: true })
    })
  }
  const [refusedShare, setRefusedShare] = useState(false)
  const accessWords = useComputerAccessWords()
  const unavailable = params.get('identity') === 'unavailable'
  const first = params.get('state') === 'first'
  const os = OS_PARAM[params.get('os') ?? 'mac']
  const shell: ComputersShell = params.get('desktop') === '1'
    ? { kind: 'desktop', os: 'windows' }
    : { kind: 'web', ...(os ? { visitorOs: os } : {}) }
  const drafts = Number(params.get('drafts') ?? 0)
  const teamId = params.get('team') === 'other' ? 'bbbbbbbb-0000-4000-8000-000000000002' : TEAM_ID
  const shared = unavailable ? sharedWithYou.map(computer => ({ ...computer,
    access: accessWords({ kind: 'person', owner: { userId: USERS[0]!.id, name: null } }) })) : sharedWithYou
  const computers = first ? team : [...yours, ...shared, ...team]
  const data: ComputersHomeData = {
    computers, firstTime: first, total: computers.length,
    ...(drafts > 0 ? { drafts: { computer: 'Studio Mac', count: drafts } } : {}),
  }
  const manifest = params.get('downloads') === 'live' ? COMPUTER_DOWNLOADS : published
  const [adding, setAdding] = useState(params.get('add') === '1')
  // `found=1` opens on the computer a code named; `link=1` arrives with the code a computer's link carried.
  const [found, setFound] = useState<FoundComputer | null>(params.get('found') === '1'
    ? { machineName: shell.kind === 'desktop' ? 'MINIS' : 'Studio Mac', os: 'macos' } : null)
  const step = ADD_STEPS.find((value) => value === params.get('step')) ?? 'installed'
  const machine = shell.kind === 'desktop' ? 'MINIS' : 'Studio Mac'
  const connection: AddConnection = {
    machineName: machine, os: shell.kind === 'desktop' ? 'windows' : 'macos',
    shares: { folders: ['nessie', 'shared'], programs: ['git *', 'pnpm *', 'node *'] },
    state: (['slow', 'online', 'cancelled'] as const).find((value) => value === params.get('connect')) ?? 'waiting',
  }
  // The session filter owns and clears "page" for pagination. Accept old fixture links on entry.
  const [detail] = useState(() => params.get('screen') === 'computer' || params.get('page') === 'computer')
  const baseComputer = params.get('access') === 'team' ? teamMachine : studioMac
  const computer = unavailable ? { ...baseComputer, sessions: baseComputer.sessions.map(session => ({ ...session,
    ticket: session.ticket ? { ...session.ticket, author: null } : null })) } : baseComputer
  return (
    <div className="flex min-h-screen flex-col bg-[color:var(--bg)] text-[color:var(--tx)] md:flex-row">
      <div className="hidden w-64 shrink-0 md:block md:min-h-screen md:self-stretch"
        style={params.get('sidebar') === 'wide' ? { width: '35vw' } : undefined}>
        <AdminSidebarNav canManageOrganization={false} isAdmin={false} isOwner={false} isSuperAdmin={false} isUoaSession
          pathname="/admin/computers" />
      </div>
      <main className="flex min-h-screen min-w-0 flex-1 flex-col">
        {detail ? (
          <ComputerPage actions={noActions} computer={computer} now={NOW} onBack={() => undefined}
            slots={{ notice: <ComputerOwnerConfirmation executorId={computer.id} /> }}
            teamName={TEAM} users={USERS} />
        ) : (
          <ComputersHome
            data={data}
            {...(params.get('help') === '0' ? { initialHelpOpen: false } : params.get('help') === '1' ? { initialHelpOpen: true } : {})}
            manifest={manifest}
            nessieAddress={params.get('server') ?? 'https://api.nessie.works'}
            now={NOW}
            onAddComputer={() => setAdding(true)}
            onConnectThisComputer={() => setAdding(true)}
            onOpenComputer={(id) => { (window as { openedComputer?: string }).openedComputer = id }}
            onPrewarmComputer={() => undefined}
            onReviewDrafts={() => undefined}
            sessionsHref="/admin/computers/sessions"
            shell={shell}
            teamName={TEAM}
            {...(params.get('sharing') === '1' ? { teamId } : {})}
            title="Computers"
          />
        )}
        <AddComputerDialog
          connection={connection}
          {...(params.get('code') === 'bad' ? { initialCodeRefusal: 'invalid' as const } : {})}
          found={found}
          {...(params.get('link') === '1' ? { initialCode: '01234567' } : {})}
          initialShowInstall={params.get('how') === '1'}
          initialStep={step}
          manifest={manifest}
          nessieAddress={params.get('server') ?? 'https://api.nessie.works'}
          onClose={() => setAdding(false)}
          onConnect={async () => ({ ok: true })}
          onConnectThisComputer={async () => {
            await hold('desktop')
            return { ok: true }
          }}
          onFinished={() => setAdding(false)}
          onKeepWaiting={() => undefined}
          onLookUpCode={async (code) => {
            await hold('lookup')
            if (code !== '01234567') return { ok: false, refusal: 'invalid' }
            setFound({ machineName: machine, os: shell.kind === 'desktop' ? 'windows' : 'macos' })
            return { ok: true }
          }}
          onOtherCode={() => setFound(null)}
          sharing={{
            scope: TEAM_ID, users: USERS, everyone: false, onlyOwner: true,
            query: { isLoading: false, isError: false, refetch: () => undefined },
            save: async () => {
              if (params.get('hold') !== 'share' || refusedShare) return true
              await hold('share')
              setRefusedShare(true)
              return false
            },
          }}
          open={adding}
          shell={shell}
          teamName={TEAM}
        />
      </main>
    </div>
  )
}

const options = new URLSearchParams(window.location.search)
const listAnswer = createListAnswer(options.get('list'), TEAM_ID, USERS[0]!.id)
const ListPage = options.get('personal') === '1' ? YourComputersPage : ComputersPage
const Screen = listAnswer ? ListPage : Fixture

// The Sessions tab reads the shared catalogue. The computer detail supplies
// its ticket and Close action by matching the reported session id.
const nativeFetch = window.fetch.bind(window)
window.fetch = async (input, init) => {
  const { pathname, searchParams } = new URL(requestUrl(input), window.location.origin)
  if (listAnswer && pathname.startsWith('/api/')) return listAnswer(pathname, searchParams)
  if (pathname === '/api/v1/executors/dev/features') return Response.json({ data: { otherSessions: true } })
  if (pathname === '/api/v1/executors/dev/machines/t3-sessions') return Response.json({ data: [] })
  if (pathname === '/api/v1/executors/executor-sessions/catalog') {
    const source = searchParams.get('source')
    if (source === 'codex') return Response.json({ data: { sections: [
      { source, availability: 'reported', nextCursor: null, rows: [] },
    ] } })
    const checkout = studioMac.sessions.find(row => row.id === CHECKOUT_SESSION)!
    const show = new URLSearchParams(window.location.search).get('access') !== 'team'
      && searchParams.get('executorId') === studioMac.id && (source === 'all' || source === 'claude')
    return Response.json({ data: { sections: show ? [{
      source: 'claude', availability: 'reported', nextCursor: null, rows: [{
        executorId: studioMac.id, executorLabel: studioMac.name,
        sessionId: checkout.id, source: 'claude', agent: 'claude', root: 'website', shared: false,
        title: checkout.title, status: checkout.status, updatedAt: checkout.updatedAt,
      }],
    }] : [] } })
  }
  return nativeFetch(input, init)
}

const client = createApiClient({ baseUrl: '', token: 'computers-home-fixture' })
// The sidebar and the owner's confirmation read the signed-in person; the
// fixture is that person, in the fixture team, with no live session behind it.
const session = { me: { auth: { providerType: 'uoa' }, context: { organizationId: 'aaaaaaaa-0000-4000-8000-000000000001',
  teamId: TEAM_ID }, session: { sessionId: 'computers-home-fixture' },
  uoaTeams: [{ active: true, label: TEAM, teamId: 'uoa-team', organizationId: 'uoa-org', avatarTeamId: TEAM_ID }],
  user: { id: USERS[0]!.id, roleIds: ['owner'], preferences: {} } },
  token: 'computers-home-fixture', startupSettled: true, sessionState: 'authenticated',
  readCurrentToken: () => 'computers-home-fixture', readCurrentUserId: () => USERS[0]!.id,
  reconcileSession: async () => null, setUoaLocale: async () => undefined } as unknown as AuthSessionContextValue
const queries = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: !listAnswer } } })
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Computers home fixture root is missing.')
document.documentElement.dataset.theme = new URLSearchParams(window.location.search).get('theme') ?? 'nessie'
void initializeLocalization().then(() => {
  createRoot(root).render(
    <QueryClientProvider client={queries}>
      <AuthSessionContext.Provider value={session}>
        <ApiClientProvider client={client}>
          <BrowserRouter><AssistantFixtureProvider><Screen /></AssistantFixtureProvider></BrowserRouter>
        </ApiClientProvider>
      </AuthSessionContext.Provider>
    </QueryClientProvider>,
  )
})
