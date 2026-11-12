import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { AppSetupCardPresenter } from '@nessie/schemas'
import { AuthSessionProvider } from '../../src/providers/AuthSessionProvider'
import { BrowserRouter } from 'react-router-dom'
import { AppSetupCard } from '../../src/components/features/channels/AppSetupCard'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

const requestId = '11111111-1111-4111-8111-111111111111'
const catalogEntryId = '22222222-2222-4222-8222-222222222222'
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
let card: AppSetupCardPresenter = {
  requestId, action: 'reconnect', status: 'offered', agent: { id: '33333333-3333-4333-8333-333333333333', name: 'CTO' },
  candidates: [{ catalogEntryId, displayName: 'Linear', shortDescription: 'Project planning and issue tracking',
    iconUrl: null, authMethod: 'bearer', capabilityCount: 12, trustLevel: 'verified' }],
  scope: { label: 'Your connection', scopeType: 'user' }, selectedCatalogEntryId: null,
  expiresAt: '2030-01-01T00:00:00.000Z', detail: null, failureCode: null,
  recovery: { failedAt: '2026-09-30T08:05:00.000Z', pausedRoutineCount: 3, resumedAt: null },
}
const setup = new URLSearchParams(location.search).has('setup')
if (setup) {
  card = { ...card, recovery: undefined, selectedCatalogEntryId: catalogEntryId,
    candidates: [{ ...card.candidates[0]!, authMethod: 'oauth2' }] }
  const saved = sessionStorage.getItem('chat-setup-card')
  if (saved) card = JSON.parse(saved) as AppSetupCardPresenter
}
const save = () => { if (setup) sessionStorage.setItem('chat-setup-card', JSON.stringify(card)) }
const fixture = { calls: [] as string[], failResume: false, failSecret: false,
  unavailable: false, secretWasReceived: false,
  finish: (failed = false) => {
    card = { ...card, status: failed ? 'failed' : 'ready', action: failed ? 'reconnect' : 'none',
      failureCode: failed ? 'oauth_access_denied' : null }
    save(); void queryClient.invalidateQueries()
  },
  showOAuthProbeFailure: () => {
    card = { ...card, action: 'reconnect', status: 'failed', failureCode: 'oauth_probe_failed',
      selectedCatalogEntryId: catalogEntryId, recovery: undefined,
      candidates: [{ ...card.candidates[0]!, displayName: 'Data Parrot',
        shortDescription: 'CRM records and account context', authMethod: 'oauth2' }] }
    void queryClient.invalidateQueries()
  } }
Object.assign(window, { __appRecoveryFixture: fixture })
const apiClient = {
  get: async () => { if (fixture.unavailable) throw new Error('not found'); return structuredClone(card) },
  post: async (path: string, body: { secret?: string }) => {
    fixture.calls.push(path)
    if (path.endsWith('/cancel') || path.endsWith('/retry')) {
      card = { ...card, action: 'reconnect', status: path.endsWith('/cancel') ? 'cancelled' : 'offered' }
      save(); return { updated: true }
    }
    if (path.endsWith('/begin') && setup) {
      card = { ...card, action: 'none', status: 'connecting', failureCode: null }
      save(); return { status: 'authorize', authorizationUrl: 'https://provider.example.test/authorize?state=fixture-only' }
    }
    if (path.endsWith('/begin')) {
      card = { ...card, action: 'none', status: 'needs_secret' }
      return { status: 'needs_secret', connectionId: 'fixture' }
    }
    if (path.endsWith('/secret')) {
      fixture.secretWasReceived = Boolean(body.secret)
      if (fixture.failSecret) throw new Error('invalid key')
      card = { ...card, action: 'resume', status: 'ready' }
      return { submitted: true }
    }
    if (path.endsWith('/resume')) {
      await new Promise((done) => { setTimeout(done, 200) })
      if (fixture.failResume) throw new Error('connection unavailable')
      card = { ...card, action: 'none', recovery: { ...card.recovery!, pausedRoutineCount: 0, resumedAt: new Date().toISOString() } }
      return { resumedCount: 3 }
    }
    throw new Error('unexpected action')
  },
} as unknown as ApiClient
window.localStorage.setItem('nessie.admin.token', 'app-recovery-evaluation')
window.fetch = async () => Response.json({ data: {
  auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' },
  context: { bootstrapMode: false, organizationId: '44444444-4444-4444-8444-444444444444', projectId: null, teamId: null },
  session: { issuedAt: '2026-09-30T00:00:00.000Z', sessionId: 'app-recovery-evaluation' },
  user: { displayName: 'Requester', email: 'fixture@example.test', id: '55555555-5555-4555-8555-555555555555', roleIds: ['member'], superAdmin: false },
} })
await initializeLocalization()
const root = document.getElementById('root')!
createRoot(root).render(<QueryClientProvider client={queryClient}>
  <AuthSessionProvider><ApiClientProvider client={apiClient}><BrowserRouter>
  <main className="min-h-screen bg-[color:var(--bg)] p-4 text-[color:var(--tx)]">
    <div className="mx-auto max-w-xl"><h1 className="text-lg font-semibold">CTO · Shared project conversation</h1>
      <AppSetupCard metadata={{ appSetupCard: { card: { kind: 'app_connect_request', schemaVersion: 1, requestId } } }} />
    </div>
  </main>
</BrowserRouter></ApiClientProvider></AuthSessionProvider></QueryClientProvider>)
