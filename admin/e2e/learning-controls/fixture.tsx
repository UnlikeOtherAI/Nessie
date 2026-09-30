import { createRoot } from 'react-dom/client'
import { useEffect, useState } from 'react'
import { BrowserRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { MeResponseSchema } from '@nessie/schemas'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { AgentKnowledgeTabs } from '../../src/components/features/agents/AgentKnowledgeTabs'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const unavailable = async (): Promise<never> => { throw new Error('Session mutation is outside this component fixture') }
const auth: AuthSessionContextValue = {
  me: MeResponseSchema.parse({ user: { id: id(1), email: 'fixture@example.invalid', displayName: 'Fixture', roleIds: ['admin'] },
    session: { sessionId: 'fixture', issuedAt: '2026-09-30T00:00:00Z' },
    context: { organizationId: id(2), projectId: id(3), teamId: id(4), bootstrapMode: false },
    auth: { providerId: 'uoa', providerType: 'oidc', autoRedirectToSso: false } }),
  sessionState: 'authenticated', sessionMode: 'renewable', token: 'fixture', bootstrapState: null,
  readCurrentToken: () => 'fixture', applyMeResponse: () => {},
  addAccount: unavailable, bootstrap: unavailable, devLogin: unavailable, importAccessToken: unavailable,
  listSignedInAccounts: unavailable, login: unavailable, logout: unavailable, reconcileSession: unavailable,
  recoveryExchange: unavailable, refreshAccessToken: unavailable, refreshSession: unavailable,
  setUoaLocale: unavailable, switchAccount: unavailable, switchContext: unavailable, switchUoaTeam: unavailable,
}
await initializeLocalization()
const root = document.getElementById('root')
if (!root) throw new Error('Missing fixture root')
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const LearningFixture = () => {
  const [me, setMe] = useState(auth.me)
  useEffect(() => {
    const changeSession = (event: Event) => setMe(MeResponseSchema.parse((event as CustomEvent<unknown>).detail))
    window.addEventListener('learning-fixture-session', changeSession)
    return () => window.removeEventListener('learning-fixture-session', changeSession)
  }, [])
  return <AuthSessionContext.Provider value={{ ...auth, me, applyMeResponse: setMe }}>
    <ApiClientProvider client={createApiClient({ baseUrl: '', token: 'fixture' })}>
      <BrowserRouter><LocalBackProvider><main className="h-screen bg-[color:var(--main)] text-[color:var(--tx)]">
        <AgentKnowledgeTabs agentId={id(5)}><p>Agent documents doorway</p></AgentKnowledgeTabs>
      </main></LocalBackProvider></BrowserRouter>
    </ApiClientProvider>
  </AuthSessionContext.Provider>
}
createRoot(root).render(<QueryClientProvider client={queries}><LearningFixture /></QueryClientProvider>)
