import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, useLocation } from 'react-router-dom'
import {
  ADD_STEPS, AddComputerDialog, type AddConnection,
} from '../../src/components/features/executors/home/AddComputerDialog'
import { COMPUTER_DOWNLOADS } from '../../src/components/features/executors/home/computer-downloads'
import { ComputerPage } from '../../src/components/features/executors/home/ComputerPage'
import { ComputersHome } from '../../src/components/features/executors/home/ComputersHome'
import type { ComputerDetail } from '../../src/components/features/executors/home/computer-page-model'
import type {
  ComputerOs, ComputerSummary, ComputersHomeData, ComputersShell, DownloadsManifest,
} from '../../src/components/features/executors/home/computers-home-model'
import type { UserRecord } from '../../src/lib/api-client'
import { initializeLocalization } from '../../src/i18n/i18n'
import { AdminSidebarNav } from '../../src/layouts/admin-shell/AdminSidebarNav'
import '../../src/styles.css'

/**
 * The Computers screens over mock data, the same components the routed page
 * fills from the API. Switches, all in the query string:
 *   state=first|some      first: nothing of the reader's own (team machines stay)
 *   tab=install|cli|computers   the home tab; absent, the state decides
 *   help=0|1              help rail closed or open; absent, open on a wide screen only
 *   os=mac|windows|linux|none   the browser's own platform
 *   desktop=1             read inside Nessie Desktop on a Windows PC
 *   drafts=N              folder edits waiting for approval
 *   downloads=live        what is really published today (computer-downloads.ts);
 *                         absent, every channel as it will read once published
 *   add=1&step=installed|code|enter|testing|connected|share
 *        &connect=waiting|slow|online|cancelled&how=1&code=bad
 *   page=computer&tab=overview|agents|people|sessions|activity&access=yours|team
 *   theme=<id>            a built-in theme; the product default, nessie, when absent
 */

const NOW = Date.parse('2026-10-06T12:00:00.000Z')
const minutesAgo = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString()
const TEAM = 'Product'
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
  { access: { kind: 'yours' }, id: 'studio-mac', lastSeenAt: minutesAgo(2), name: 'Studio Mac',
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

const studioMac: ComputerDetail = {
  ...yours[0]!,
  agents: ['CTO', 'Scout'],
  agentChoices: [
    { allowed: true, name: 'CTO', role: 'Engineering lead' },
    { allowed: true, name: 'Scout', role: 'Research' },
    { allowed: false, name: 'Release bot', role: 'Builds and releases' },
    { allowed: false, name: 'CFO', role: 'Finance' },
    { allowed: false, name: 'Personal Assistant', role: 'Yours' },
  ],
  allowed: {
    apps: ['Google Chrome', 'Claude Code'],
    folders: ['~/Nessie', '~/Projects/website', '/Users/Shared'],
    programs: ['git', 'pnpm', 'node', 'make'],
    websites: ['github.com', 'nessie.works'],
  },
  drafts: [
    { agent: 'Scout', folders: 2, id: 'draft-1', reviewedAt: minutesAgo(35) },
  ],
  history: [
    { at: minutesAgo(4), text: 'CTO ran pnpm test in ~/Projects/website (passed)' },
    { at: minutesAgo(35), text: 'Scout edited copies of 2 folders; waiting for your approval' },
    { at: minutesAgo(60 * 5), text: 'You allowed Scout to use this computer' },
    { at: minutesAgo(60 * 26), text: 'Connected to Nessie' },
  ],
  inUse: [{ agent: 'Scout', conversation: '#sales', person: 'you', until: '14:30' }],
  models: ['llama3.2 (Ollama)', 'nomic-embed (Ollama)'],
  sessions: [
    { agent: 'CTO', id: 's1', program: 'Claude Code', startedAt: minutesAgo(14), status: 'working',
      title: 'Fix the checkout form validation', viewers: ['Marek Novák'] },
    { agent: 'Scout', id: 's2', program: 'Terminal', startedAt: minutesAgo(60 * 3), status: 'done',
      title: 'Export last month’s invoices', viewers: [] },
    { agent: 'CTO', id: 's3', program: 'Codex', startedAt: minutesAgo(60 * 28), status: 'failed',
      title: 'Upgrade dependencies', viewers: [] },
  ],
  sharing: { everyoneInTeam: false, owner: 'Ondrej Rafaj (you)', people: [{ name: 'Marek Novák', role: 'use' }],
    projects: ['Website relaunch'] },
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
  windows: { url: 'https://github.com/UnlikeOtherAI/Nessie/releases/download/executor-edge/Nessie-Executor-Windows.msi' },
}

const OS_PARAM: Record<string, ComputerOs> = { linux: 'linux', mac: 'macos', windows: 'windows' }

const Fixture = () => {
  const location = useLocation()
  const params = new URLSearchParams(location.search)
  const first = params.get('state') === 'first'
  const os = OS_PARAM[params.get('os') ?? 'mac']
  const shell: ComputersShell = params.get('desktop') === '1'
    ? { kind: 'desktop', os: 'windows' }
    : { kind: 'web', ...(os ? { visitorOs: os } : {}) }
  const drafts = Number(params.get('drafts') ?? 0)
  const computers = first ? team : [...yours, ...sharedWithYou, ...team]
  const data: ComputersHomeData = {
    computers, firstTime: first, total: computers.length,
    ...(drafts > 0 ? { drafts: { computer: 'Studio Mac', count: drafts } } : {}),
  }
  const manifest = params.get('downloads') === 'live' ? COMPUTER_DOWNLOADS : published
  const [adding, setAdding] = useState(params.get('add') === '1')
  const step = ADD_STEPS.find((value) => value === params.get('step')) ?? 'installed'
  const machine = shell.kind === 'desktop' ? 'MINIS' : 'Studio Mac'
  const connection: AddConnection = {
    machineName: machine, os: shell.kind === 'desktop' ? 'windows' : 'macos',
    shares: { folders: ['nessie', 'shared'], programs: ['git *', 'pnpm *', 'node *'] },
    state: (['slow', 'online', 'cancelled'] as const).find((value) => value === params.get('connect')) ?? 'waiting',
  }
  const page = params.get('page')
  const computer: ComputerDetail = params.get('access') === 'team'
    ? { ...studioMac, access: { kind: 'team' }, sharing: { ...studioMac.sharing, everyoneInTeam: true, owner: 'Marek Novák' } }
    : studioMac
  return (
    <div className="flex min-h-screen flex-col bg-[color:var(--bg)] text-[color:var(--tx)] md:flex-row">
      <div className="hidden w-64 shrink-0 md:block md:min-h-screen md:self-stretch">
        <AdminSidebarNav canManageOrganization={false} isAdmin={false} isOwner={false} isSuperAdmin={false} isUoaSession
          pathname="/admin/computers" />
      </div>
      <main className="flex min-h-screen min-w-0 flex-1 flex-col">
        {page === 'computer' ? (
          <ComputerPage computer={computer} now={NOW} onBack={() => undefined} teamName={TEAM}
            users={USERS} />
        ) : (
          <ComputersHome
            data={data}
            {...(params.get('help') === '0' ? { initialHelpOpen: false } : params.get('help') === '1' ? { initialHelpOpen: true } : {})}
            manifest={manifest}
            nessieAddress="https://api.nessie.works"
            now={NOW}
            onAddComputer={() => setAdding(true)}
            onConnectThisComputer={() => setAdding(true)}
            onOpenComputer={(id) => { (window as { openedComputer?: string }).openedComputer = id }}
            onPrewarmComputer={() => undefined}
            onReviewDrafts={() => undefined}
            sessionsHref="/admin/computers/sessions"
            shell={shell}
            teamName={TEAM}
            title="Computers"
          />
        )}
        <AddComputerDialog
          connection={connection}
          {...(params.get('code') === 'bad' ? { initialCodeRefusal: 'invalid' as const } : {})}
          initialShowInstall={params.get('how') === '1'}
          initialStep={step}
          manifest={manifest}
          nessieAddress="https://api.nessie.works"
          onClose={() => setAdding(false)}
          onConnectThisComputer={async () => ({ ok: true })}
          onFinished={() => setAdding(false)}
          onKeepWaiting={() => undefined}
          onShare={async () => true}
          onSubmitCode={async (code) => (code === '01234567' ? { ok: true } : { ok: false, refusal: 'invalid' })}
          open={adding}
          shell={shell}
          teamName={TEAM}
          users={USERS}
        />
      </main>
    </div>
  )
}

const client = createApiClient({ baseUrl: '', token: 'computers-home-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Computers home fixture root is missing.')
document.documentElement.dataset.theme = new URLSearchParams(window.location.search).get('theme') ?? 'nessie'
void initializeLocalization().then(() => {
  createRoot(root).render(
    <QueryClientProvider client={queries}>
      <ApiClientProvider client={client}>
        <BrowserRouter><Fixture /></BrowserRouter>
      </ApiClientProvider>
    </QueryClientProvider>,
  )
})
