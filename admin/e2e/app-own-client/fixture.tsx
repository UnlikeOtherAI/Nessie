import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { AppConnectionSummaryRecord, AppDetailRecord } from '@nessie/schemas'
import { createRoot } from 'react-dom/client'
import { useEffect, useState } from 'react'
import { BrowserRouter } from 'react-router-dom'
import { AppConnectDialog } from '../../src/components/features/apps/AppConnectDialog'
import { AppConnectionsList } from '../../src/components/features/apps/AppConnectionsList'
import { AppSetupOwnAppForm } from '../../src/components/features/channels/AppSetupOwnApp'
import { AuthSessionProvider } from '../../src/providers/AuthSessionProvider'
import '../../src/styles.css'

const id = '11111111-1111-4111-8111-111111111111'
const account = '22222222-2222-4222-8222-222222222222'
const user = '33333333-3333-4333-8333-333333333333'
const before = new URLSearchParams(location.search).has('before')
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const control = { calls: [] as Array<{ path: string; clientId?: string; hasSecret?: boolean }>,
  configured: false, connected: false, holdConnect: false, holdSave: false, holdVerify: false,
  failSave: false, refuse: false, releaseConnect: () => undefined, releaseSave: () => undefined,
  releaseVerify: () => undefined, authorize: (ok: boolean) => {
    if (ok) { control.connected = true; window.dispatchEvent(new Event('own-client-updated')) }
  },
  secretsInCache: () => queryClient.getMutationCache().getAll().some(mutation =>
    JSON.stringify(mutation.state.variables ?? {}).includes('synthetic-client-secret')),
}
declare global { interface Window { __ownClientFixture: typeof control } }
window.__ownClientFixture = control

const connection = (): AppConnectionSummaryRecord => ({ id: account, scopeId: user, scopeType: 'user',
  displayName: 'Your research account', status: control.connected ? 'connected' : 'error',
  errorMessage: control.connected ? null : 'Sign in to finish connecting this account.',
  lastConnectedAt: control.connected ? '2026-10-26T12:00:00.000Z' : null,
  canDisconnect: true, canReconnect: true, canRefreshCapabilities: false })
const detail = (): AppDetailRecord => ({ id, slug: 'research-crm', name: 'research-crm',
  displayName: 'Research CRM', shortDescription: 'Synthetic research account', longDescription: null,
  authMethod: 'oauth2', appSource: 'custom', distribution: 'remote', state: control.connected ? 'connected' : 'error',
  connectionCount: 1, connections: [connection()], aliases: [], tags: [], categories: ['crm_sales'],
  primaryCategory: 'crm_sales', trustLevel: 'unknown', iconUrl: null, vendor: null,
  nessieApproved: false, madeByNessie: false, nessieApproval: null, managedByIntegration: false,
  featured: false, featuredOrder: null, locked: false, lockScopes: [], locks: [], canLock: false,
  availableForNewConnections: true, canEditTransport: false, capabilities: { tools: [] }, agentsWithAccess: [],
  toolCount: null, resourceCount: null, promptCount: null, setupSurface: null,
  repositoryUrl: null, documentationUrl: null, websiteUrl: null })

const api = { get: async (path: string) => {
  if (path.startsWith('/api/apps/')) {
    if (control.holdVerify) await new Promise<void>(resolve => { control.releaseVerify = resolve })
    return detail()
  }
  return []
}, post: async (path: string, body: { clientId?: string; clientSecret?: string }) => {
  control.calls.push({ path, ...(path.endsWith('/oauth-client')
    ? { clientId: body.clientId, hasSecret: Boolean(body.clientSecret) } : {}) })
  if (control.refuse) throw Object.assign(new Error('This account is not available to you.'), { code: 'CONNECT_FORBIDDEN' })
  if (path.endsWith('/oauth-client')) {
    if (control.holdSave) await new Promise<void>(resolve => { control.releaseSave = resolve })
    if (control.failSave) throw Object.assign(new Error('The connection could not be saved.'), { code: 'CONNECTION_FAILED' })
    control.configured = true
  } else if (control.holdConnect) await new Promise<void>(resolve => { control.releaseConnect = resolve })
  if (!control.configured) {
    if (before) throw Object.assign(new Error('This provider has no registration endpoint.'),
      { code: 'CLIENT_REGISTRATION_FAILED' })
    return { status: 'needs_client', connectionId: account, clientSecretRequired: true,
      redirectUri: `${location.origin}/api/mcp/oauth/callback` }
  }
  return { status: 'authorize', connectionId: account,
    authorizationUrl: `${location.origin}/e2e/app-own-client/oauth.html?state=synthetic` }
}, delete: async () => undefined } as unknown as ApiClient

window.localStorage.setItem('nessie.admin.token', 'synthetic-own-client-session')
window.fetch = async () => Response.json({ data: {
  auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' },
  context: { bootstrapMode: false, organizationId: '44444444-4444-4444-8444-444444444444',
    projectId: null, teamId: '55555555-5555-4555-8555-555555555555' },
  session: { issuedAt: '2026-10-26T12:00:00.000Z', sessionId: 'synthetic-session' },
  user: { id: user, displayName: 'Researcher', email: 'researcher@example.test', roleIds: ['member'], superAdmin: false },
} })

const Fixture = () => {
  const [open, setOpen] = useState(false)
  const [reconnecting, setReconnecting] = useState<AppConnectionSummaryRecord | null>(null)
  const [pending, setPending] = useState(false)
  const [, refresh] = useState(0)
  useEffect(() => {
    const changed = () => refresh(value => value + 1)
    window.addEventListener('own-client-updated', changed)
    return () => window.removeEventListener('own-client-updated', changed)
  }, [])
  const app = detail()
  return <QueryClientProvider client={queryClient}><AuthSessionProvider>
    <ApiClientProvider client={api}><BrowserRouter>
      <main className="min-h-screen bg-[color:var(--bg)] p-4 text-[color:var(--tx)] sm:p-8">
        <div className="mx-auto grid max-w-3xl gap-6">
          <h1 className="text-2xl font-semibold">Research CRM</h1>
          {new URLSearchParams(location.search).has('card') ? <section className="grid gap-4">
            <h2 className="text-lg font-semibold">Research assistant · app setup</h2>
            <AppSetupOwnAppForm agentName="Research assistant" pending={pending} onSubmit={() => {
              setPending(true); control.releaseSave = () => setPending(false)
            }} />
          </section> : <AppConnectionsList app={app} onConnectAnother={() => setOpen(true)} onReconnect={setReconnecting} />}
        </div>
        <AppConnectDialog app={app} open={open || reconnecting !== null} reconnectConnection={reconnecting}
          onClose={() => { setOpen(false); setReconnecting(null) }} />
      </main>
    </BrowserRouter></ApiClientProvider>
  </AuthSessionProvider></QueryClientProvider>
}
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Fixture root is missing')
createRoot(root).render(<Fixture />)
