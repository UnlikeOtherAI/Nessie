import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { AppSetupCardPresenter } from '@nessie/schemas'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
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
    iconUrl: null, authMethod: 'bearer', capabilityCount: 12, trustLevel: 'verified',
    trust: 'notReviewed' }],
  scope: { label: 'Your connection', scopeType: 'user' }, selectedCatalogEntryId: null,
  expiresAt: '2030-01-01T00:00:00.000Z', detail: null, failureCode: null,
  recovery: { failedAt: '2026-09-30T08:05:00.000Z', pausedRoutineCount: 3, resumedAt: null },
}
const fixture = { calls: [] as string[], failResume: false, failSecret: false,
  unavailable: false, secretWasReceived: false,
  holdResumeRead: false, releaseRead: undefined as (() => void) | undefined,
  failNextResumeRead: new URLSearchParams(location.search).get('failReadAfter') === 'resume',
  showOAuthProbeFailure: () => {
    card = { ...card, action: 'reconnect', status: 'failed', failureCode: 'oauth_probe_failed',
      selectedCatalogEntryId: catalogEntryId, recovery: undefined,
      candidates: [{ ...card.candidates[0]!, displayName: 'Data Parrot',
        shortDescription: 'CRM records and account context', authMethod: 'oauth2' }] }
    void queryClient.invalidateQueries()
  } }
Object.assign(window, { __appRecoveryFixture: fixture })
const apiClient = {
  get: async (path: string) => {
    if (path !== `/api/v1/integrations/agent-app-connection-requests/${requestId}`) throw new Error('unexpected read')
    if (card.recovery?.resumedAt && fixture.holdResumeRead) {
      fixture.holdResumeRead = false
      await new Promise<void>((resolve) => { fixture.releaseRead = resolve })
    }
    if (card.recovery?.resumedAt && fixture.failNextResumeRead) {
      fixture.failNextResumeRead = false
      throw new Error('refresh unavailable')
    }
    if (fixture.unavailable) throw new Error('not found')
    return structuredClone(card)
  },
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
// AppIcon needs the session context. Leave the browser session and locale requests alone.
const session = { token: null, me: null } as unknown as AuthSessionContextValue
await initializeLocalization()
const root = document.getElementById('root')!
createRoot(root).render(<QueryClientProvider client={queryClient}>
  <AuthSessionContext.Provider value={session}><ApiClientProvider client={apiClient}><BrowserRouter>
  <main className="min-h-screen bg-[color:var(--bg)] p-4 text-[color:var(--tx)]">
    <div className="mx-auto max-w-xl"><h1 className="text-lg font-semibold">CTO · Shared project conversation</h1>
      <AppSetupCard metadata={{ appSetupCard: { card: { kind: 'app_connect_request', schemaVersion: 1, requestId } } }} />
    </div>
  </main>
</BrowserRouter></ApiClientProvider></AuthSessionContext.Provider></QueryClientProvider>)
