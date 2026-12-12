import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { MeResponse } from '@nessie/schemas'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { initializeLocalization } from '../../src/i18n/i18n'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { redeemSessionDebugCode } from '../../src/lib/session-debug-import'
import { storeToken } from '../../src/lib/storage'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { SiteAgentEmbedPage } from '../../src/pages/SiteAgentEmbedPage'
import { SiteAgentSignInPage } from '../../src/pages/SiteAgentSignInPage'
import { LoginPage } from '../../src/pages/LoginPage'
import { LocalizationProvider } from '../../src/providers/LocalizationProvider'
import { ThemeProvider } from '../../src/providers/ThemeProvider'

// Upstream authentication is controlled here; this fixture exercises the real
// protected frame/controller, not a live UOA sign-in or identity provider.
const fixtureAuth = await fetch('/__site-agent-fixture/auth').then((response) => response.json()) as {
  teamId: string; signedIn: boolean; userId?: string; organizationId?: string; apiOrigin?: string
}
const me = { auth: { providerId: 'uoa', providerType: 'uoa' },
  session: { sessionId: '78000000-0000-4000-8000-000000000008' },
  context: { organizationId: fixtureAuth.organizationId ?? '78000000-0000-4000-8000-000000000001',
    projectId: '78000000-0000-4000-8000-000000000002', teamId: fixtureAuth.teamId },
  user: { id: fixtureAuth.userId ?? '78000000-0000-4000-8000-000000000004', roleIds: ['owner'],
    preferences: { theme: 'nessie' } }, memberships: [],
  uoaTeams: [{ organizationId: fixtureAuth.organizationId ?? '78000000-0000-4000-8000-000000000001',
    teamId: fixtureAuth.teamId, label: 'Fixture team', active: true }],
} as unknown as MeResponse
const FrameFixture = () => {
  const [authenticated, setAuthenticated] = useState(() => window.parent === window || fixtureAuth.signedIn)
  const signIn = async (code: string, siteAgent?: { installationId: string; hostOrigin: string }) => {
    const payload = await redeemSessionDebugCode(code, siteAgent)
    storeToken(payload.token)
    activateTeamContent({ apiOrigin: fixtureAuth.apiOrigin ?? location.origin, userId: me.user.id,
      organizationId: me.context.organizationId, teamId: me.context.teamId })
    setAuthenticated(true)
  }
  const session = { me: authenticated ? me : null, sessionState: authenticated ? 'authenticated' : 'unauthenticated',
    readCurrentAccountSlot: () => null, redeemLoginCode: signIn,
    switchUoaTeam: async () => undefined } as unknown as AuthSessionContextValue
  const network = createApiClient({ baseUrl: location.origin,
    token: authenticated ? `frame-fixture-${fixtureAuth.teamId}` : null })
  const get: typeof network.get = (path, schema) =>
    (path.startsWith('/api/site-agent/') || path.startsWith('/api/v1/billing-platform/billing/')) ? network.get(path, schema)
    : Promise.resolve((path === '/api/auth/providers' ? [] : null) as never)
  const client = { ...network, get }
  return <AuthSessionContext.Provider value={session}>
    <ApiClientProvider client={client}><RouterProvider router={router} /></ApiClientProvider>
  </AuthSessionContext.Provider>
}
activateTeamContent({ apiOrigin: fixtureAuth.apiOrigin ?? location.origin, userId: me.user.id,
  organizationId: me.context.organizationId, teamId: me.context.teamId })
const router = createMemoryRouter([
  { path: '/site-agent/embed/:publicId', element: <SiteAgentEmbedPage /> },
  { path: '/site-agent/sign-in/:publicId', element: <SiteAgentSignInPage /> },
  { path: '/login', element: <ThemeProvider><LocalizationProvider><LoginPage /></LocalizationProvider></ThemeProvider> },
], { initialEntries: [new URLSearchParams(location.search).has('fixtureLogin')
  ? { pathname: '/login', state: { continueTo: location.pathname + location.search } }
  : location.pathname + location.search] })
if (window.parent === window) storeToken('fixture-grant-source-token')
Object.assign(window, { __frameFixtureId: crypto.randomUUID(), __frameFixtureTeamId: fixtureAuth.teamId })
await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <FrameFixture />
  </QueryClientProvider>,
)
