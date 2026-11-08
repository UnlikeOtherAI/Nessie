import { OrganizationIdSchema, TeamIdSchema } from '@nessie/executor-protocol/ids'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { FinanceNativeIssuerPage } from '../../src/components/features/finance/native-issuer'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { activateTeamContent, retireTeamContent } from '../../src/lib/team-content-context'
import i18n, { initializeLocalization } from '../../src/i18n/i18n'
import { isLanguage } from '../../src/i18n/languages'
import { NavigationFixtureFrame } from '../support/NavigationFixtureFrame'
import { makeMe } from '../live-entitlements/data'
import { createIssuerFixture, issuerIds } from './data'
import '../../src/styles.css'

if (!import.meta.env.DEV || import.meta.env.VITE_NESSIE_FINANCE_NATIVE_ISSUER_E2E_FIXTURE !== '1')
  throw new Error('Native issuer fixture is local-only and requires its explicit preview flag')
const params = new URLSearchParams(location.search)
const language = params.get('locale') ?? 'en-GB'
if (!isLanguage(language)) throw new Error('Unsupported fixture locale')
localStorage.setItem('nessie.language', language)
document.documentElement.dataset.theme = params.get('theme') ?? 'nessie'
const fixture = createIssuerFixture(params.get('state') === 'first')
if (params.get('state') === 'viewOnly') fixture.actions({ configure: false, createSeries: false })
if (params.get('state') === 'denied') fixture.actions({ view: false, configure: false, createSeries: false })
const me = makeMe('member'); me.user.superAdmin = true
me.context.organizationId = OrganizationIdSchema.parse(issuerIds.organizationId)
me.context.teamId = TeamIdSchema.parse(issuerIds.teamId)
activateTeamContent({ apiOrigin: location.origin, userId: me.user.id,
  organizationId: issuerIds.organizationId, teamId: issuerIds.teamId })
Object.assign(window, { __issuerFixture: fixture, __issuerRetire: retireTeamContent })
const blockedApi = Object.fromEntries(['get', 'getPage', 'post', 'postPage', 'put', 'patch', 'delete']
  .map(key => [key, () => Promise.reject(new Error('The issuer fixture forbids network API calls'))])) as unknown as ApiClient
const router = createMemoryRouter([{ element: <NavigationFixtureFrame />, children: [
  { path: '/finance/live/issuer', element: <FinanceNativeIssuerPage gateway={fixture.gateway} /> },
  { path: '*', element: <FinanceNativeIssuerPage /> },
] }], { initialEntries: ['/finance/live/issuer' + (params.get('tab') ? '?tab=' + params.get('tab') : '')] })
const catalogs = import.meta.glob('../../src/i18n/locales/*/financeNativeIssuer.json', { import: 'default' })
const start = async () => {
  await initializeLocalization()
  const load = catalogs['../../src/i18n/locales/' + language + '/financeNativeIssuer.json']
  if (!load) throw new Error('Issuer fixture catalog is missing')
  i18n.addResourceBundle(language, 'financeNativeIssuer', await load(), true, true)
  await i18n.changeLanguage(language)
  const root = document.getElementById('root')
  if (!root) throw new Error('Issuer fixture root is missing')
  createRoot(root).render(<QueryClientProvider client={new QueryClient()}>
    <AuthSessionContext.Provider value={{ me } as AuthSessionContextValue}>
      <ApiClientProvider client={blockedApi}><RouterProvider router={router} /></ApiClientProvider>
    </AuthSessionContext.Provider>
  </QueryClientProvider>)
}
void start()
