import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, useLocation } from 'react-router-dom'
import {
  AddComputerDialog, type AddStep, type ConnectState,
} from '../../src/components/features/executors/home/AddComputerDialog'
import { ComputerPage } from '../../src/components/features/executors/home/ComputerPage'
import { ComputersHome } from '../../src/components/features/executors/home/ComputersHome'
import type {
  ComputerAllowed, ComputerDetail, ComputerPageActions,
} from '../../src/components/features/executors/home/computer-page-model'
import type {
  ComputerOs, ComputerSummary, ComputersHomeData, ComputersShell, DownloadsManifest,
} from '../../src/components/features/executors/home/computers-home-model'
import type { UserRecord } from '../../src/lib/api-client'
import { initializeLocalization } from '../../src/i18n/i18n'
import { AdminSidebarNav } from '../../src/layouts/admin-shell/AdminSidebarNav'
import '../../src/styles.css'

/**
 * The Computers screens over mock data, for approving the design before the
 * facade exists. Switches, all in the query string:
 *   state=first|some      first: nothing of the reader's own (team machines stay)
 *   tab=install|cli|computers   the home tab; absent, the state decides
 *   help=0|1              help rail closed or open; absent, open on a wide screen only
 *   os=mac|windows|linux|none   the browser's own platform
 *   desktop=1             read inside Nessie Desktop on a Windows PC
 *   drafts=N              folder edits waiting for approval
 *   add=1&step=1..5&connect=checking|connected&how=1&code=bad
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
  { access: { kind: 'yours' }, agents: ['CTO', 'Scout'], id: 'studio-mac', lastSeenAt: minutesAgo(2), name: 'Studio Mac',
    os: 'macos', presence: 'online', running: 1 },
  { access: { kind: 'yours' }, agents: [], id: 'thinkpad', lastSeenAt: minutesAgo(60 * 24 * 3), name: 'Ondrej’s ThinkPad',
    os: 'linux', presence: 'offline', running: 0 },
]
const sharedWithYou: ComputerSummary[] = [
  { access: { by: 'Marek Novák', kind: 'person' }, agents: ['Scout'], id: 'marek-pc', lastSeenAt: minutesAgo(11),
    name: 'Marek’s PC', os: 'windows', presence: 'online', running: 0 },
]
const team: ComputerSummary[] = [
  { access: { kind: 'team' }, agents: ['CTO', 'Release bot'], id: 'build-server', lastSeenAt: minutesAgo(0),
    name: 'Build server', os: 'linux', presence: 'online', running: 3 },
  { access: { kind: 'project', name: 'Website relaunch' }, agents: [], id: 'render-box', lastSeenAt: minutesAgo(60 * 30),
    name: 'Render box', os: 'windows', presence: 'paused', running: 0 },
]

const allowedOnStudioMac: ComputerAllowed = {
  apps: ['Claude Code', 'Kelpie'],
  folders: ['nessie', 'website', 'shared'],
  programs: ['git', 'pnpm', 'node', 'make'],
}

const studioMac: ComputerDetail = {
  ...yours[0]!,
  agentChoices: [
    { allowed: true, id: 'agent-cto', name: 'CTO', role: 'Engineering lead' },
    { allowed: true, id: 'agent-scout', name: 'Scout', role: 'Research' },
    { allowed: false, id: 'agent-release', name: 'Release bot', role: 'Builds and releases' },
    { allowed: false, id: 'agent-cfo', name: 'CFO', role: 'Finance' },
    { allowed: false, id: 'agent-pa', name: 'Personal Assistant', role: null },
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
    { agent: 'CTO', canClose: true, canOpen: true, closing: false, existing: false, id: 's1', program: 'Claude Code', reason: null,
      status: 'working', ticket: { author: 'Ondrej Rafaj', href: '/projects/website/board?task=t1', title: 'Checkout form validation' },
      title: 'Fix the checkout form validation', updatedAt: minutesAgo(1) },
    { agent: 'Scout', canClose: false, canOpen: true, closing: false, existing: false, id: 's2', program: 'Terminal', reason: null,
      status: 'done', ticket: null, title: 'Export last month’s invoices', updatedAt: minutesAgo(60 * 3) },
    { agent: null, canClose: false, canOpen: true, closing: false, existing: false, id: 's3', program: 'Codex', reason: null,
      status: 'failed', ticket: null, title: 'Upgrade dependencies', updatedAt: minutesAgo(60 * 28) },
  ],
  sharing: {
    candidates: {
      people: USERS.slice(1).map((user) => ({ id: user.id, name: user.displayName })),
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
  sessions: studioMac.sessions.filter((session) => session.id !== 's1')
    .map((session) => ({ ...session, agent: null, canClose: false })),
  sharing: null,
}

const noActions: ComputerPageActions = {
  onCloseSession: () => undefined, onEndUse: () => undefined, onLifecycle: () => undefined,
  onManageModels: () => undefined, onOpenSession: () => undefined, onRename: () => undefined,
  onReviewDraft: () => undefined, onSetAgent: () => undefined, onShare: () => undefined,
}

const manifest: DownloadsManifest = {
  apt: [
    '# Debian 12+ and Ubuntu 22.04+',
    'curl -fsSL https://packages.nessie.works/nessie-computer.asc | sudo tee /etc/apt/keyrings/nessie-computer.asc >/dev/null',
    'echo "deb [signed-by=/etc/apt/keyrings/nessie-computer.asc] https://packages.nessie.works/apt stable main" '
      + '| sudo tee /etc/apt/sources.list.d/nessie-computer.list >/dev/null',
    'sudo apt-get update && sudo apt-get install nessie-computer',
    '# it then prints an eight-digit code: enter it here with Add a computer',
    'nessie-computer login --api nessie',
  ],
  dnf: [
    '# Fedora, Rocky Linux 9+ and AlmaLinux 9+',
    'sudo curl -fsSL https://packages.nessie.works/nessie-computer.repo -o /etc/yum.repos.d/nessie-computer.repo',
    'sudo dnf install nessie-computer',
    '# it then prints an eight-digit code: enter it here with Add a computer',
    'nessie-computer login --api nessie',
  ],
  homebrew: [
    '# macOS 15+, Apple Silicon',
    'brew install --cask unlikeotherai/tap/nessie-computer',
    '# then open Nessie Computer from Applications and choose Add team',
  ],
  macos: { requirement: 'macOS 15 or later · Apple Silicon', size: '48 MB', url: '/downloads/Nessie-Computer-macOS.dmg',
    version: '1.4.0' },
  windows: { requirement: 'Windows 10 or 11 · 64-bit', size: '62 MB', url: '/downloads/Nessie-Computer-Windows.msi',
    version: '1.4.0' },
}

const OS_PARAM: Record<string, ComputerOs> = { linux: 'linux', mac: 'macos', windows: 'windows' }

const Fixture = () => {
  const location = useLocation()
  const params = new URLSearchParams(location.search)
  const first = params.get('state') === 'first'
  const os = OS_PARAM[params.get('os') ?? 'mac']
  const shell: ComputersShell = params.get('desktop') === '1'
    ? { kind: 'desktop', machineName: 'MINIS', os: 'windows' }
    : { kind: 'web', ...(os ? { visitorOs: os } : {}) }
  const drafts = Number(params.get('drafts') ?? 0)
  const data: ComputersHomeData = {
    computers: first ? team : [...yours, ...sharedWithYou, ...team],
    ...(drafts > 0 ? { drafts: { agent: 'Scout', computer: 'Studio Mac', count: drafts } } : {}),
  }
  const [adding, setAdding] = useState(params.get('add') === '1')
  const step = Number(params.get('step') ?? 1) as AddStep
  const connect = (params.get('connect') ?? 'checking') as ConnectState
  const page = params.get('page')
  const computer = params.get('access') === 'team' ? teamMachine : studioMac
  return (
    <div className="flex min-h-screen flex-col bg-[color:var(--bg)] text-[color:var(--tx)] md:flex-row">
      <div className="hidden w-64 shrink-0 md:block md:min-h-screen md:self-stretch">
        <AdminSidebarNav canManageOrganization={false} isAdmin={false} isOwner={false} isSuperAdmin={false} isUoaSession
          pathname="/admin/computers" />
      </div>
      <main className="flex min-h-screen min-w-0 flex-1 flex-col">
        {page === 'computer' ? (
          <ComputerPage actions={noActions} computer={computer} now={NOW} onBack={() => undefined}
            teamName={TEAM} users={USERS} />
        ) : (
          <ComputersHome
            data={data}
            {...(params.get('help') === '0' ? { initialHelpOpen: false } : params.get('help') === '1' ? { initialHelpOpen: true } : {})}
            manifest={manifest}
            nessieAddress="app.nessie.works"
            now={NOW}
            onAddComputer={() => setAdding(true)}
            onConnectThisComputer={() => setAdding(true)}
            onOpenComputer={() => undefined}
            onReviewDrafts={() => undefined}
            shell={shell}
            teamName={TEAM}
          />
        )}
        <AddComputerDialog
          initialCodeFailed={params.get('code') === 'bad'}
          initialConnect={connect}
          initialShowInstall={params.get('how') === '1'}
          initialStep={step}
          manifest={manifest}
          nessieAddress="app.nessie.works"
          onClose={() => setAdding(false)}
          onFinished={() => setAdding(false)}
          open={adding}
          shell={shell}
          teamName={TEAM}
          users={USERS}
          verified={{ allowed: allowedOnStudioMac, machineName: shell.kind === 'desktop' ? 'MINIS' : 'Studio Mac',
            os: shell.kind === 'desktop' ? 'windows' : 'macos' }}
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
