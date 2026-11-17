import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { AppSetupCardPresenter } from '@nessie/schemas'
import { AuthSessionProvider } from '../../src/providers/AuthSessionProvider'
import { BrowserRouter } from 'react-router-dom'
import { AppSetupCard } from '../../src/components/features/channels/AppSetupCard'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'
import { shellBootFixture } from '../navigation/shell-boot-fixture.mjs'
import type { MeResponse } from '@nessie/schemas'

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
const fixture = { calls: [] as string[], failResume: false, failSecret: false,
  unavailable: false, secretWasReceived: false,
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
// Every read here is the session read, and the shell starts from boot, which carries the same session.
const session = {
  auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' },
  context: { bootstrapMode: false, organizationId: '44444444-4444-4444-8444-444444444444',
    projectId: '44444444-4444-4444-8444-4444444444a1', teamId: '44444444-4444-4444-8444-4444444444a2' },
  session: { issuedAt: '2026-09-30T00:00:00.000Z', sessionId: 'app-recovery-evaluation' },
  user: { displayName: 'Requester', email: 'fixture@example.test', id: '55555555-5555-4555-8555-555555555555', roleIds: ['member'], superAdmin: false },
} as unknown as MeResponse
window.fetch = async (input) => Response.json({ data: new URL(input instanceof Request ? input.url : String(input),
  window.location.origin).pathname === '/api/shell/boot' ? shellBootFixture(session) : session })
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
