import type { ApiClient } from '@nessie/client-core'
import type { MeResponse } from '@nessie/schemas'
import { ApiClientProvider } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'

import { initializeLocalization } from '../../src/i18n/i18n'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { NewSiteAgentPage, SiteAgentDetailPage, SiteAgentsPage } from '../../src/pages/admin/SiteAgentsPage'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { ToastProvider } from '../../src/providers/ToastProvider'
import type { SiteAgentInstallation } from '../../src/facades/site-agents/hooks'
import '../../src/styles.css'

const scenario = new URLSearchParams(location.search).get('state') ?? 'returning'
const teamId = '71000000-0000-4000-8000-000000000003'
const me = {
  context: { organizationId: '71000000-0000-4000-8000-000000000001',
    projectId: '71000000-0000-4000-8000-000000000002',
    teamId: scenario === 'no-team' ? null : teamId },
  user: { id: '71000000-0000-4000-8000-000000000004',
    roleIds: scenario === 'denied' ? ['member'] : ['owner'] },
} as MeResponse
const session = { me } as AuthSessionContextValue
const id = '71000000-0000-4000-8000-000000000005'
const initial: SiteAgentInstallation = {
  id, teamId, agentId: '71000000-0000-4000-8000-000000000006',
  publicId: 'site_test', name: 'Orders', frontendOrigin: 'https://orders.example.test',
  scriptUrl: 'https://api.example.test/api/site-agent/script.js',
  instructions: 'Help staff find orders and prepare drafts.', state: 'draft', conversationEnabled: false,
  createdAt: '2026-10-17T00:00:00.000Z',
}
const rows = scenario === 'empty' || scenario === 'new' ? [] : [initial]
const writes: string[] = []
Object.assign(window, { __siteAgentsFixture: { rows, writes } })

const client = {
  get: async (path: string) => {
    if (path === '/api/v1/comms/site-agents') return rows
    if (path.endsWith('/host-identity')) return null
    if (path.startsWith('/api/v1/comms/site-agents/')) {
      return rows.find((row) => row.id === path.slice('/api/v1/comms/site-agents/'.length))
    }
    throw new Error(`Unexpected fixture read: ${path}`)
  },
  post: async (path: string, input: SiteAgentInstallation) => {
    writes.push(`POST ${path}`)
    const row = { ...initial, ...input, id: input.id }
    rows.push(row)
    return row
  },
  patch: async (path: string, input: Partial<SiteAgentInstallation>) => {
    writes.push(`PATCH ${path}`)
    const row = rows[0]
    if (!row) throw new Error(`No fixture row for ${path}`)
    Object.assign(row, input)
    return row
  },
  delete: async (path: string) => {
    writes.push(`DELETE ${path}`)
    rows.splice(0, rows.length)
  },
} as unknown as ApiClient

activateTeamContent({ apiOrigin: location.origin, userId: me.user.id,
  organizationId: me.context.organizationId, teamId })
const entry = scenario === 'new' ? '/admin/site-agents/new'
  : scenario === 'detail' ? `/admin/site-agents/${id}` : '/admin/site-agents'
const router = createMemoryRouter([
  { path: '/admin/site-agents', element: <SiteAgentsPage /> },
  { path: '/admin/site-agents/new', element: <NewSiteAgentPage /> },
  { path: '/admin/site-agents/:installationId', element: <SiteAgentDetailPage /> },
], { initialEntries: [entry] })

await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AuthSessionContext.Provider value={session}>
      <ApiClientProvider client={client}>
        <LocalBackProvider><ToastProvider><RouterProvider router={router} /></ToastProvider></LocalBackProvider>
      </ApiClientProvider>
    </AuthSessionContext.Provider>
  </QueryClientProvider>,
)
