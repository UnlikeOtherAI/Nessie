import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, useLocation } from 'react-router-dom'
import {
  AddComputerDialog, type AddStep, type ConfirmState,
} from '../../src/components/features/executors/home/AddComputerDialog'
import { ComputersHome } from '../../src/components/features/executors/home/ComputersHome'
import type {
  ComputerOs, ComputerSummary, ComputersHomeData, ComputersShell, DownloadsManifest,
} from '../../src/components/features/executors/home/computers-home-model'
import { initializeLocalization } from '../../src/i18n/i18n'
import { AdminSidebarNav } from '../../src/layouts/admin-shell/AdminSidebarNav'
import '../../src/styles.css'

/**
 * The Computers home over mock data, for approving the design before the
 * facade exists. Switches, all in the query string:
 *   state=first|some   first: nothing of the reader's own (team machines stay)
 *   os=mac|windows|linux|none   the browser's own platform
 *   desktop=1          read inside Nessie Desktop on a Windows PC
 *   drafts=N           reviewed changes waiting
 *   add=1&step=1..5&confirm=form|waiting|confirmed|declined|expired
 *   theme=<id>          a built-in theme; the product default, nessie, when absent
 */

const NOW = Date.parse('2026-10-06T12:00:00.000Z')
const minutesAgo = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString()

const yours: ComputerSummary[] = [
  { agents: ['CTO', 'Scout'], id: 'studio-mac', lastSeenAt: minutesAgo(2), liveSessions: 1, name: 'Studio Mac',
    os: 'macos', presence: 'online' },
  { agents: [], id: 'thinkpad', lastSeenAt: minutesAgo(60 * 24 * 3), liveSessions: 0, name: 'Ondrej’s ThinkPad',
    os: 'linux', presence: 'offline' },
]
const sharedWithYou: ComputerSummary[] = [
  { agents: ['Scout'], id: 'marek-pc', lastSeenAt: minutesAgo(11), liveSessions: 0, name: 'Marek’s PC', os: 'windows',
    presence: 'online', sharedBy: 'Marek Novák' },
]
const team: ComputerSummary[] = [
  { agents: ['CTO', 'Release bot'], id: 'build-server', lastSeenAt: minutesAgo(0), liveSessions: 3, name: 'Build server',
    os: 'linux', presence: 'online', via: 'Everyone in your team' },
  { agents: [], id: 'render-box', lastSeenAt: minutesAgo(60 * 30), liveSessions: 0, name: 'Render box', os: 'windows',
    presence: 'paused', via: 'Project: Website relaunch' },
]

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
  const data: ComputersHomeData = {
    drafts: { agent: 'Scout', computer: 'Studio Mac', count: Number(params.get('drafts') ?? 0) },
    sharedWithYou: first ? [] : sharedWithYou,
    team,
    yours: first ? [] : yours,
  }
  const [adding, setAdding] = useState(params.get('add') === '1')
  const step = Number(params.get('step') ?? 1) as AddStep
  const confirm = (params.get('confirm') ?? 'form') as ConfirmState
  return (
    <div className="flex min-h-screen flex-col bg-[color:var(--bg)] text-[color:var(--tx)] md:flex-row">
      <div className="hidden w-64 shrink-0 md:block md:min-h-screen md:self-stretch">
        <AdminSidebarNav canManageOrganization={false} isAdmin={false} isOwner={false} isSuperAdmin={false} isUoaSession
          pathname="/admin/computers" />
      </div>
      <main className="flex min-h-screen min-w-0 flex-1 flex-col">
        <ComputersHome
          data={data}
          manifest={manifest}
          nessieAddress="app.nessie.works"
          now={NOW}
          onAddComputer={() => setAdding(true)}
          onConnectThisComputer={() => setAdding(true)}
          onReviewDrafts={() => undefined}
          path={(id) => `/admin/computers/${id}`}
          shell={shell}
          teamName="Product"
        />
        <AddComputerDialog
          initialConfirm={confirm}
          initialStep={step}
          manifest={manifest}
          nessieAddress="app.nessie.works"
          onClose={() => setAdding(false)}
          onFinished={() => setAdding(false)}
          open={adding}
          preview={{ fingerprint: 'sha256:7f3a9c21e4b8d05a6c1f2e9b3d7a8c4e5f6a1b2c3d4e5f60718293a4b5c6d7e8', machineName: shell.kind === 'desktop' ? 'MINIS' : 'Studio Mac',
            os: shell.kind === 'desktop' ? 'windows' : 'macos' }}
          shell={shell}
          teamName="Product"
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
