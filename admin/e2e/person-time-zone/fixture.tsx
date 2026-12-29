import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { DeviceTimeZoneBridge } from '../../src/bridges/DeviceTimeZoneBridge'
import { PersonSettingsSection } from '../../src/components/features/person-settings/PersonSettingsSection'
import { WorkingHoursEditor } from '../../src/components/features/team-calendar/WorkingHoursEditor'
import { SettingsPanel } from '../../src/components/shared/SettingsPanel'
import { OrganizationPage } from '../../src/pages/admin/OrganizationPage'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import { ThemeProvider } from '../../src/providers/ThemeProvider'
import { LocalizationProvider } from '../../src/providers/LocalizationProvider'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { tenantHostKeys } from '../../src/facades/team/keys'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

/**
 * A person's time zone on the real components over an in-memory settings
 * store (docs/standards/person-settings.md → "Time zone"): Settings › Profile,
 * the Calendar's working hours and Admin › Organisation › Profile, with the
 * device sync mounted as the shell mounts it. `?state=none` starts with no
 * zone of the person's own (the organisation keeps Europe/London), `chosen`
 * with America/New_York chosen.
 */
if (!import.meta.env.DEV) throw new Error('Time zone fixture is development-only')
await initializeLocalization()
const params = new URLSearchParams(location.search)
const surface = params.get('surface') ?? 'profile'
const state = params.get('state') ?? 'none'
const refuseFirst = params.get('refuse')
const teamId = '79000000-0000-4000-8000-000000000001'
const organizationId = '79000000-0000-4000-8000-000000000002'
const userId = '79000000-0000-4000-8000-000000000003'
const team = {
  id: teamId, name: 'Design', slug: 'design', externallyManaged: false,
  organizationId, organizationWide: false, memberCount: 3, callProvider: 'google_meet',
  callProviderAvailability: { google_meet: true, jitsi: true, microsoft_teams: true },
}
const organization = {
  id: organizationId, name: 'Studio', role: 'owner', logoAttachmentId: null,
  nameManagedExternally: false, stripImageMetadata: true,
  administration: { status: 'allowed' }, theme: null,
}
const me = {
  auth: { providerId: 'local', providerType: 'local-bootstrap' },
  context: { organizationId, teamId, projectId: null }, memberships: [], uoaTeams: [],
  user: { id: userId, email: 'owner@example.test', displayName: 'Fixture Owner', roleIds: ['owner'] },
}

type Scope = 'organization' | 'team' | 'user'
const day = { start: '09:00', end: '17:00' }
const store: Record<string, Partial<Record<Scope, unknown>>> = {
  'clock.timeZone': {
    organization: { timeZone: 'Europe/London' },
    ...(state === 'chosen' ? { user: { timeZone: 'America/New_York' } } : {}),
  },
  'person.workingHours': { user: { days: { mon: day, tue: day, wed: day, thu: day, fri: day, sat: null, sun: null } } },
}
const writes: Array<{ key: string; body: { scope: Scope; value: unknown; teamId?: string } }> = []
const levels: Record<Scope, Scope[]> = {
  organization: ['organization'], team: ['team', 'organization'], user: ['user', 'team', 'organization'],
}
const resolved = (key: string, scope: Scope) => {
  const setAtScope = levels[scope].find((level) => store[key]?.[level] !== undefined) ?? null
  return { key, value: setAtScope ? store[key]![setAtScope] : null, setAtScope, lockedAtScope: null,
    canEdit: true, lockedHere: false }
}
activateTeamContent({ apiOrigin: location.origin, userId, organizationId, teamId })
const api = {
  get: async (path: string) => {
    const url = new URL(path, location.origin)
    if (url.pathname === '/api/v1/workflows/settings/scoped') {
      const scope = (url.searchParams.get('scope') ?? 'user') as Scope
      return { settings: (url.searchParams.get('keys') ?? '').split(',').filter(Boolean)
        .map((key) => resolved(key, scope)) }
    }
    if (path === '/api/v1/identity/teams') return [{ ...team }]
    if (path === '/api/v1/identity/organizations/current') return { ...organization }
    if (path === '/api/v1/identity/themes') return { themes: [], organizationDefault: null, teamDefault: null,
      effectiveDefault: 'blckwhte', canManageOrganization: true, canManageTeam: true }
    throw new Error(`Unexpected fixture read: ${path}`)
  },
  put: async (path: string, body: { scope: Scope; value: unknown; teamId?: string }) => {
    const key = decodeURIComponent(path.replace('/api/v1/workflows/settings/scoped/', ''))
    writes.push({ key, body })
    if (key === refuseFirst && writes.filter((write) => write.key === key).length === 1) {
      throw new Error('First settings write refused by fixture')
    }
    const levelsOfKey = store[key] ?? (store[key] = {})
    if (body.value === null) delete levelsOfKey[body.scope]
    else levelsOfKey[body.scope] = body.value
    return { settings: [resolved(key, body.scope)] }
  },
} as unknown as ApiClient
const session = {
  me, token: null, sessionState: 'authenticated', sessionMode: 'cookie', admission: {},
  reconcileSession: async () => null, setUoaLocale: async () => undefined,
} as never
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
queryClient.setQueryData(tenantHostKeys.resolve(location.hostname), { teamHostBaseDomain: 'example.test' })
Object.assign(window, { timeZoneFixture: { writes, store } })
const router = createMemoryRouter([
  { path: '/settings/profile', element: <SettingsPanel title="Profile"><PersonSettingsSection /></SettingsPanel> },
  { path: '/calendar', element: <SettingsPanel title="Calendar"><WorkingHoursEditor first={null} /></SettingsPanel> },
  { path: '/admin/organisation', element: <OrganizationPage /> },
], { initialEntries: [surface === 'calendar' ? '/calendar'
  : surface === 'organization' ? '/admin/organisation' : '/settings/profile'] })
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <ApiClientProvider client={api}>
      <AuthSessionContext.Provider value={session}>
        <LocalizationProvider><ThemeProvider><LocalBackProvider>
          <DeviceTimeZoneBridge />
          <div style={{ height: '100dvh', background: 'var(--main)' }}><RouterProvider router={router} /></div>
        </LocalBackProvider></ThemeProvider></LocalizationProvider>
      </AuthSessionContext.Provider>
    </ApiClientProvider>
  </QueryClientProvider>,
)
