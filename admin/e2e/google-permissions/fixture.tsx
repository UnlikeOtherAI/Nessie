import { GOOGLE_REGISTRATION_DEFAULT_CAPABILITIES, type AccountRecord } from '@nessie/schemas'
import { GOOGLE_CAPABILITIES } from '@nessie/schemas/google-capabilities'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom'
import { ScopeRequestCard } from '../../src/components/features/channels/ScopeRequestCard'
import { GooglePage } from '../../src/pages/settings/GooglePage'
import { GoogleAccountPage, PersonalAccountPage } from '../../src/pages/settings/AccountPage'
import { ConnectionsPage } from '../../src/pages/settings/ConnectionsPage'
import { AdminSidebarNav } from '../../src/layouts/admin-shell/AdminSidebarNav'
import { SettingsSidebarNav } from '../../src/layouts/admin-shell/SettingsSidebarNav'
import { initializeLocalization } from '../../src/i18n/i18n'
import { useTrackLocationKey } from '../../src/navigation/redirect'
import { AuthSessionProvider, useAuthSession } from '../../src/providers/AuthSessionProvider'
import { ExternalAuthProvider } from '../../src/providers/ExternalAuthProvider'
import { ExternalAuthRouterBridge } from '../../src/bridges/ExternalAuthRouterBridge'
import '../../src/styles.css'

const account: AccountRecord = {
  actions: [], agents: { canManage: false, count: null, rule: 'requester' }, capabilities: [],
  connectedAt: '2026-09-28T09:00:00.000Z', detail: null, id: 'comms:google-fixture', integration: 'google-workspace',
  kind: 'comms', label: 'alex@example.com', lastActiveAt: null,
  owner: { displayName: 'Alex', isViewer: true, kind: 'person', userId: 'alex' },
  purpose: 'mail', scope: 'person', service: 'google', serviceName: 'Google',
  status: { remedy: 'none', sentence: 'Connected.', word: 'connected' },
}
const connection = {
  id: 'google-fixture', provider: 'google', status: 'active', externalUserId: 'alex@example.com',
  grantedScopes: [], initialSyncCompletedAt: null, lastSuccessfulSyncAt: null,
  resourceCount: 0, syncedResourceCount: 0, resources: [],
  capabilities: GOOGLE_CAPABILITIES.map((capability) => ({
    ...capability, granted: capability.id === 'gmail.read', blocked: capability.id === 'gmail.read',
    declined: capability.id === 'calendar.write',
  })),
}
const readConnection = () => {
  const granted = new Set<string>(JSON.parse(sessionStorage.getItem('google-fixture-granted') ?? '[]'))
  return {
    ...connection,
    status: sessionStorage.getItem('google-fixture-reauthorize') ? 'error' : 'active',
    capabilities: connection.capabilities.map((capability) => ({
      ...capability,
      granted: capability.granted || granted.has(capability.id),
      declined: capability.declined && !granted.has(capability.id),
    })),
  }
}
const client = {
  get: async (path: string) => {
    if (path === '/api/v1/identity/accounts?scope=me') {
      sessionStorage.setItem('google-fixture-account-reads', String(Number(sessionStorage.getItem('google-fixture-account-reads') ?? '0') + 1))
      return { accounts: sessionStorage.getItem('google-fixture-connected') ? [account] : [] }
    }
    if (path === '/api/v1/comms/providers') {
      if (sessionStorage.getItem('google-fixture-provider-error')) throw Error('Provider read failed')
      return { providers: [{
        provider: 'google', available: !sessionStorage.getItem('google-fixture-unavailable'),
        // `google-fixture-operator-default`: the operator approved only the registration default.
        ...(sessionStorage.getItem('google-fixture-operator-default')
          ? { approvedCapabilities: [...GOOGLE_REGISTRATION_DEFAULT_CAPABILITIES] } : {}),
      }] }
    }
    if (path === '/api/v1/comms/connections') return { connections: [readConnection()] }
    if (path === '/api/v1/comms/connections/google-fixture') return readConnection()
    if (path === '/api/v1/identity/accounts/comms%3Agoogle-fixture') return {
      account, usedIn: { agents: [], projects: [], automations: [], browsers: [], hiddenCount: 0 },
    }
    if (path.endsWith('/agents')) return path.startsWith('/api/v1/identity/accounts/')
      ? { agents: [], rule: 'requester', canManage: false, manageReason: 'Your agents use Google when you ask.' } : []
    if (path === '/api/v1/comms/gmail/send-grants') return { grants: [] }
    if (path === '/api/v1/messaging/personal-assistant') return { agent: null }
    if (path.includes('billing')) throw Error('Billing unavailable in fixture')
    throw Error(`Unexpected GET ${path}`)
  },
  getPage: async (path: string) => {
    if (path === '/api/v1/workflows/workflow-runs?status=failed&countOnly=true') return { data: [], meta: { total: 0 } }
    throw Error(`Unexpected paged GET ${path}`)
  },
  post: async (path: string, body: unknown) => {
    if (path.endsWith('/google/start')) {
      if (sessionStorage.getItem('google-fixture-start-error')) throw Error('Consent unavailable')
      sessionStorage.setItem('google-fixture-request', JSON.stringify(body))
      return { authorizeUrl: 'ReactNativeWebView' in window
        ? 'https://accounts.google.com/o/oauth2/v2/auth?state=fixture'
        : '/google-consent-fixture' }
    }
    throw Error(`Unexpected POST ${path}`)
  },
  patch: async (_path: string, body: { disabledCapabilities: string[] }) => {
    connection.capabilities = connection.capabilities.map((capability) => ({
      ...capability, blocked: body.disabledCapabilities.includes(capability.id),
    }))
    return connection
  },
} as unknown as ApiClient
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
// The in-chat cards a Google tool posts: no Google account yet, then an
// account without the permission.
const ChatCards = () => <div className="grid max-w-2xl gap-4 p-6">
  <ScopeRequestCard metadata={{ card: { capabilityId: 'gmail.read', kind: 'google_scope_request', remedy: 'connect' } }} />
  <ScopeRequestCard metadata={{ card: { capabilityId: 'calendar.read', kind: 'google_scope_request', remedy: 'grant' } }} />
</div>
const Fixture = () => {
  useTrackLocationKey()
  const location = useLocation()
  const { sessionState } = useAuthSession()
  if (sessionState !== 'authenticated') return null
  return <div className="flex h-screen bg-[color:var(--bg)] text-[color:var(--tx)]">
    <div className={location.pathname === '/admin' ? 'w-full' : 'hidden w-60 shrink-0 md:block'}>
      {location.pathname.startsWith('/admin') ? <AdminSidebarNav
        canManageOrganization isAdmin isOwner isSuperAdmin={false} isUoaSession={false}
        pathname={location.pathname}
      /> : <SettingsSidebarNav pathname={location.pathname} />}
    </div>
    <main className="min-w-0 flex-1"><ExternalAuthRouterBridge /><Routes>
      <Route path="/chat/google-cards" element={<ChatCards />} />
      <Route path="/admin" element={null} />
      <Route path="/admin/agents" element={null} />
      <Route path="/admin/personal/google" element={<GooglePage />} />
      <Route path="/admin/personal/google/:accountId" element={<GoogleAccountPage />} />
      <Route path="/admin/personal/accounts/:accountId" element={<PersonalAccountPage />} />
      <Route path="/admin/personal/accounts" element={<ConnectionsPage />} />
      <Route path="/settings/google" element={<GooglePage />} />
      <Route path="/settings/google/:accountId" element={<GoogleAccountPage />} />
      <Route path="/settings/accounts/:accountId" element={<PersonalAccountPage />} />
      <Route path="/settings/accounts" element={<ConnectionsPage />} />
    </Routes></main>
  </div>
}
await initializeLocalization()
const root = document.getElementById('root')
if (!root) throw Error('Missing fixture root')
createRoot(root).render(<QueryClientProvider client={queryClient}>
  <AuthSessionProvider><ApiClientProvider client={client}>
    <ExternalAuthProvider><BrowserRouter><Fixture /></BrowserRouter></ExternalAuthProvider>
  </ApiClientProvider></AuthSessionProvider>
</QueryClientProvider>)
