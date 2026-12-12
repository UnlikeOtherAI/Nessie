import { useState } from 'react'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, Link, RouterProvider } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { TeamDangerSection } from '../../src/components/features/settings/TeamDangerSection'
import { TeamArchivedNotice } from '../../src/components/features/settings/TeamArchivedNotice'
import { TeamArchiveReceiptPage } from '../../src/pages/TeamArchiveReceiptPage'
import { ToolsPage } from '../../src/pages/ToolsPage'
import { TenantHostGate } from '../../src/layouts/tenant/TenantHostGate'
import { SettingsPanel } from '../../src/components/shared/SettingsPanel'
import { initializeLocalization } from '../../src/i18n/i18n'
import i18n from '../../src/i18n/i18n'
import { ThemeProvider } from '../../src/providers/ThemeProvider'
import { LocalizationProvider } from '../../src/providers/LocalizationProvider'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { activateTeamContent, retireTeamContent } from '../../src/lib/team-content-context'
import { writePendingThemeChoice } from '../../src/lib/theme-storage'
import '../../src/styles.css'

if (!import.meta.env.DEV || import.meta.env.VITE_NESSIE_TEAM_DANGER_FIXTURE !== '1') {
  throw new Error('Team archive fixture requires its explicit development flag')
}
await initializeLocalization()
const params = new URLSearchParams(location.search)
// Match the signed-in and signed-out captures with one explicit fixture palette.
writePendingThemeChoice('daylight')
if (params.has('language')) await i18n.changeLanguage(params.get('language')!)
const state = params.get('state') ?? 'ready'
const integration = params.get('flow') === 'integration'
const fixture = { calls: 0, requestIds: [] as string[], continued: false, retired: false,
  release: () => {}, retire: () => {} }
Object.assign(window, { teamDangerFixture: fixture })
const teamName = 'Design Studio'
const organizationId = '78000000-0000-4000-8000-000000000001'
const teamId = '78000000-0000-4000-8000-000000000002'
const userId = '78000000-0000-4000-8000-000000000003'
activateTeamContent({ apiOrigin: location.origin, organizationId, teamId, userId })
const api = { get: async (url: string) => {
  if (url === '/api/v1/identity/themes') return { themes: [], organizationDefault: null, teamDefault: null,
    effectiveDefault: 'daylight', canManageOrganization: true, canManageTeam: true }
  if (url === '/api/v1/identity/organizations/current') return { id: organizationId, name: 'Studio', theme: null,
    administration: { status: 'allowed' } }
  if (url.endsWith('/archive/access')) return { visible: true, canArchive: true }
  if (url === '/api/v1/integrations/mcp/tools') return []
  if (url === '/api/v1/billing-platform/billing/capability') return { canManageBilling: true }
  throw new Error(`Unexpected fixture read: ${url}`)
}, post: async (url: string, body: { requestId: string }) => {
  if (url !== `/api/v1/identity/teams/${teamId}/archive/prepare`) throw new Error(`Unexpected fixture mutation: ${url}`)
  fixture.requestIds.push(body.requestId)
  return { ticket: 'fixture-receipt-ticket' }
} } as unknown as ApiClient
const session = { me: { auth: { providerType: 'uoa' }, context: { organizationId, teamId },
  session: { sessionId: 'fixture-session' },
  uoaTeams: [{ active: true, label: teamName, teamId: 'uoa-team', organizationId: 'uoa-org', avatarTeamId: teamId }],
  user: { id: userId, roleIds: ['owner'], preferences: { theme: 'daylight' } } },
  token: 'fixture-only-bearer', startupSettled: true, sessionState: 'authenticated',
  readCurrentToken: () => 'fixture-only-bearer', readCurrentUserId: () => userId,
  reconcileSession: async () => null, setUoaLocale: async () => undefined } as unknown as AuthSessionContextValue
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })

if (integration) {
  const saved = params.get('entry') === 'receipt' ? sessionStorage.getItem('team-danger-fixture-operation') : null
  let archived = Boolean(saved), stopped = state !== 'pending'
  let lostReceipt = state === 'receipt-failed'
  if (saved) fixture.requestIds.push(saved)
  const nativeFetch = window.fetch.bind(window)
  fixture.release = () => { stopped = true }
  window.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.origin)
    if (url.pathname === '/api/team-archive/receipt' && archived && lostReceipt) {
      lostReceipt = false
      return new Response('{}', { status: 503 })
    }
    if (url.pathname === '/api/team-archive/receipt') return new Response(JSON.stringify(archived ? { data: {
      id: fixture.requestIds[0], status: stopped ? 'ARCHIVED' : 'STOPPING_BILLING', access_stopped: true,
      billing_stopped: stopped, deletion_held: true, permanently_deleted: false,
    } } : { error: { code: 'ARCHIVE_NOT_CONFIRMED' } }), { status: archived ? 200 : 404 })
    if (url.pathname === `/api/v1/identity/teams/${teamId}/archive`) {
      fixture.calls += 1
      if (state === 'failed') return new Response('{}', { status: 403 })
      archived = true
      sessionStorage.setItem('team-danger-fixture-operation', fixture.requestIds[0]!)
      fixture.retire()
      return new Response('{}', { status: 202 })
    }
    return nativeFetch(input, init)
  }
}

const DangerFixture = () => {
  const { t } = useTranslation('settings')
  const [done, setDone] = useState(state === 'done')
  if (done) return <TeamArchivedNotice teamName={teamName}
    onContinue={() => { fixture.continued = true }} />
  return <SettingsPanel title={t('danger.title')}>
    <TeamDangerSection teamId="design-studio" teamName={teamName} onArchive={async (requestId) => {
      fixture.calls += 1
      fixture.requestIds.push(requestId)
      if (state === 'failed') throw new Error('Simulated archive refusal')
      if (state === 'pending') await new Promise<void>((resolve) => { fixture.release = resolve })
      setDone(true)
    }} />
  </SettingsPanel>
}
const HomeFixture = () => {
  return <SettingsPanel title="Advanced">
    <Link to="/admin/advanced/tools?source=danger">Danger</Link>
  </SettingsPanel>
}
const router = createMemoryRouter([
  { path: '/admin/advanced', element: <HomeFixture /> },
  { path: '/admin/advanced/tools', element: integration ? <ToolsPage /> : <DangerFixture /> },
  { path: '/team-archived', element: <TeamArchiveReceiptPage /> },
  { path: '/login', element: <button type="button" onClick={() => { fixture.continued = true }}>Sign in</button> },
], { initialEntries: [params.get('entry') === 'receipt' ? '/team-archived' : '/admin/advanced'] })
if (integration) {
  const reflectReceipt = (pathname: string) => {
    if (pathname === '/team-archived' || pathname === '/login') window.history.replaceState(null, '', pathname)
  }
  reflectReceipt(router.state.location.pathname)
  router.subscribe(value => reflectReceipt(value.location.pathname))
}
const FixtureProviders = () => {
  const [auth, setAuth] = useState(() => params.get('entry') === 'receipt' ? { ...session,
    me: null, token: null, sessionState: 'unauthenticated' as const,
    readCurrentToken: () => null, readCurrentUserId: () => null } : session)
  fixture.retire = () => { fixture.retired = true; retireTeamContent(); setAuth({ ...session, me: null, token: null,
    sessionState: 'unauthenticated', readCurrentToken: () => null, readCurrentUserId: () => null }) }
  return <QueryClientProvider client={queryClient}><ApiClientProvider client={api}>
    <AuthSessionContext.Provider value={auth}><LocalizationProvider><ThemeProvider><LocalBackProvider>
    <div style={{ height: '100dvh', background: 'var(--main)' }}>{integration
      ? <TenantHostGate><RouterProvider router={router} /></TenantHostGate> : <RouterProvider router={router} />}</div>
    </LocalBackProvider></ThemeProvider></LocalizationProvider></AuthSessionContext.Provider>
  </ApiClientProvider></QueryClientProvider>
}
createRoot(document.getElementById('root')!).render(<FixtureProviders />)
