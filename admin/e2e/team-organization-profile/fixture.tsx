import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { OrganizationPage } from '../../src/pages/admin/OrganizationPage'
import { TeamPage } from '../../src/pages/admin/TeamPage'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import { ThemeProvider } from '../../src/providers/ThemeProvider'
import { LocalizationProvider } from '../../src/providers/LocalizationProvider'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { tenantHostKeys } from '../../src/facades/team/keys'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

if (!import.meta.env.DEV) throw new Error('Profile fixture is development-only')
await initializeLocalization()
const params = new URLSearchParams(location.search)
const surface = params.get('surface') ?? 'team'
const state = params.get('state') ?? 'managed'
const teamId = '78000000-0000-4000-8000-000000000001'
const organizationId = '78000000-0000-4000-8000-000000000002'
const userId = '78000000-0000-4000-8000-000000000003'
const managed = state !== 'local'
const providers = params.get('providers') ?? 'all'
const team = {
  id: teamId, name: 'Design', slug: 'design', externallyManaged: managed,
  organizationId, organizationWide: false, memberCount: 3, callProvider: 'google_meet',
  callProviderAvailability: {
    google_meet: providers === 'all', jitsi: providers !== 'none', microsoft_teams: providers === 'all',
  },
}
const organization = {
  id: organizationId, name: 'Studio', role: 'owner', logoAttachmentId: null,
  nameManagedExternally: managed, stripImageMetadata: true,
  administration: { status: 'allowed' }, theme: null,
}
const writes: Array<{ path: string; body: { name?: string; slug?: string; callProvider?: string } }> = []
const me = {
  auth: { providerId: 'uoa', providerType: 'uoa' },
  context: { organizationId, teamId, projectId: null }, memberships: [],
  uoaTeams: managed ? [{ active: true, teamId, organizationId, label: team.name,
    teamSlug: team.slug, orgSlug: 'studio', role: 'owner', orgRole: 'owner' }] : [],
  user: { id: userId, email: 'owner@example.test', displayName: 'Fixture Owner', roleIds: ['owner'] },
}
activateTeamContent({ apiOrigin: location.origin, userId, organizationId, teamId })
const api = {
  get: async (path: string) => {
    if (path === '/api/v1/identity/teams') return [{ ...team }]
    if (path === '/api/v1/identity/organizations/current') return { ...organization }
    // The organisation's Profile also shows the default time zones: none set here.
    if (path.startsWith('/api/v1/workflows/settings/scoped?')) return { settings: [] }
    if (path === '/api/v1/identity/themes') return { themes: [], organizationDefault: null, teamDefault: null,
      effectiveDefault: 'blckwhte', canManageOrganization: true, canManageTeam: true }
    throw new Error(`Unexpected fixture read: ${path}`)
  },
  patch: async (path: string, body: { name?: string; slug?: string; callProvider?: string }) => {
    writes.push({ path, body })
    if (state === 'refused') throw new Error('This name could not be saved. Try again.')
    if (path === `/api/v1/identity/teams/${teamId}/settings`
      && body.callProvider === 'jitsi' && team.callProviderAvailability.jitsi) {
      team.callProvider = body.callProvider
      return { id: team.id, callProvider: team.callProvider }
    }
    if (path === `/api/v1/identity/teams/${teamId}`) { Object.assign(team, body); return { ...team } }
    if (path === '/api/v1/identity/organizations/current') { Object.assign(organization, body); return { ...organization } }
    throw new Error(`Unexpected fixture write: ${path}`)
  },
} as unknown as ApiClient
const session = {
  me, token: null, sessionState: 'authenticated', sessionMode: 'cookie', admission: {},
  reconcileSession: async () => null, setUoaLocale: async () => undefined,
} as never
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
queryClient.setQueryData(tenantHostKeys.resolve(location.hostname), { teamHostBaseDomain: 'example.test' })
Object.assign(window, { profileFixture: { writes } })
const teamPath = `/admin/teams/${teamId}${params.get('tab') === 'overrides' ? '?tab=overrides' : ''}`
const router = createMemoryRouter([
  { path: '/admin/teams/:teamId', element: <TeamPage /> },
  { path: '/admin/organisation', element: <OrganizationPage /> },
], { initialEntries: [surface === 'team' ? teamPath : '/admin/organisation'] })
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <ApiClientProvider client={api}>
      <AuthSessionContext.Provider value={session}>
        <LocalizationProvider><ThemeProvider><LocalBackProvider>
          <div style={{ height: '100dvh', background: 'var(--main)' }}><RouterProvider router={router} /></div>
        </LocalBackProvider></ThemeProvider></LocalizationProvider>
      </AuthSessionContext.Provider>
    </ApiClientProvider>
  </QueryClientProvider>,
)
