import { useState } from 'react'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { TeamDangerSection } from '../../src/components/features/settings/TeamDangerSection'
import { TeamArchivedNotice } from '../../src/components/features/settings/TeamArchivedNotice'
import { SettingsPanel } from '../../src/components/shared/SettingsPanel'
import { SettingsGroup, SettingsLinkRow } from '../../src/components/shared/SettingsRows'
import { initializeLocalization } from '../../src/i18n/i18n'
import i18n from '../../src/i18n/i18n'
import { ThemeProvider } from '../../src/providers/ThemeProvider'
import { LocalizationProvider } from '../../src/providers/LocalizationProvider'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import { activateTeamContent } from '../../src/lib/team-content-context'
import '../../src/styles.css'

if (!import.meta.env.DEV || import.meta.env.VITE_NESSIE_TEAM_DANGER_FIXTURE !== '1') {
  throw new Error('Team archive fixture requires its explicit development flag')
}
await initializeLocalization()
const params = new URLSearchParams(location.search)
if (params.has('language')) await i18n.changeLanguage(params.get('language')!)
const state = params.get('state') ?? 'ready'
const fixture = { calls: 0, requestIds: [] as string[], continued: false, release: () => {} }
Object.assign(window, { teamDangerFixture: fixture })
const teamName = 'Design Studio'
const organizationId = '78000000-0000-4000-8000-000000000001'
const teamId = '78000000-0000-4000-8000-000000000002'
const userId = '78000000-0000-4000-8000-000000000003'
activateTeamContent({ apiOrigin: location.origin, organizationId, teamId, userId })
const api = { get: async (url: string) => {
  if (url === '/api/themes') return { themes: [], organizationDefault: null, teamDefault: null,
    effectiveDefault: 'daylight', canManageOrganization: true, canManageTeam: true }
  if (url === '/api/organizations/current') return { id: organizationId, name: 'Studio', theme: null }
  throw new Error(`Unexpected fixture read: ${url}`)
} } as unknown as ApiClient
const session = { me: { auth: { providerType: 'uoa' }, context: { organizationId, teamId },
  user: { id: userId, roleIds: ['owner'], preferences: { theme: 'daylight' } } },
  token: null, sessionState: 'authenticated', setUoaLocale: async () => undefined } as never
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })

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
  const { t } = useTranslation('settings')
  return <SettingsPanel title="Advanced">
    <SettingsGroup title="Advanced" description="">
      <SettingsLinkRow title={<span className="text-[color:var(--danger-text)]">{t('danger.title')}</span>}
        to="/admin/advanced/danger" />
    </SettingsGroup>
  </SettingsPanel>
}
const router = createMemoryRouter([
  { path: '/admin/advanced', element: <HomeFixture /> },
  { path: '/admin/advanced/danger', element: <DangerFixture /> },
], { initialEntries: ['/admin/advanced'] })
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}><ApiClientProvider client={api}>
    <AuthSessionContext.Provider value={session}><LocalizationProvider><ThemeProvider><LocalBackProvider>
    <div style={{ height: '100dvh', background: 'var(--main)' }}><RouterProvider router={router} /></div>
    </LocalBackProvider></ThemeProvider></LocalizationProvider></AuthSessionContext.Provider>
  </ApiClientProvider></QueryClientProvider>,
)
