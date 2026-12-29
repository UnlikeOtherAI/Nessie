import { OrganizationIdSchema, TeamIdSchema } from '@nessie/schemas'
import { DEFAULT_FINANCE_INVOICE_APPEARANCE, type FinanceInvoiceLogo } from '@nessie/schemas/finance-invoice-appearance'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { FinanceNativeIssuerPage } from '../../src/components/features/finance/native-issuer'
import { ActiveFinanceEntityProvider, useActiveFinanceEntity } from '../../src/facades/finance-entities/active-entity'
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
const multiEntityMode = params.get('entities') === 'uk-cz'
const fixture = createIssuerFixture(params.get('state') === 'first')
// Only the runner with an intercepted logo endpoint supplies an attachment.
const logo = (window as Window & { __issuerPreviewLogo?: FinanceInvoiceLogo }).__issuerPreviewLogo
if (fixture.state && logo) fixture.state.appearance = { ...DEFAULT_FINANCE_INVOICE_APPEARANCE, logo }
const ukFixture = createIssuerFixture(true)
const czFixture = createIssuerFixture(true)
if (params.get('state') === 'viewOnly') fixture.actions({ configure: false, createSeries: false })
if (params.get('state') === 'denied') fixture.actions({ view: false, configure: false, createSeries: false })
const me = makeMe('member'); me.user.superAdmin = true
me.context.organizationId = OrganizationIdSchema.parse(issuerIds.organizationId)
me.context.teamId = TeamIdSchema.parse(issuerIds.teamId)
activateTeamContent({ apiOrigin: location.origin, userId: me.user.id,
  organizationId: issuerIds.organizationId, teamId: issuerIds.teamId })
Object.assign(window, { __issuerFixture: fixture, __ukFixture: ukFixture, __czFixture: czFixture, __issuerRetire: retireTeamContent })

const ukEntityId = '77777777-7777-4777-8777-777777777771'
const czEntityId = '77777777-7777-4777-8777-777777777772'
const mockEntitiesResponse = {
  organizationId: issuerIds.organizationId,
  teamId: issuerIds.teamId,
  entities: [
    {
      id: ukEntityId, organizationId: issuerIds.organizationId, teamId: issuerIds.teamId,
      slug: 'unlikeotherai-uk', bookKey: 'default', name: 'UnlikeOtherAI Ltd', legalName: 'UnlikeOtherAI Ltd',
      entityKind: 'company',
      countryCode: 'GB', currency: 'GBP', legalForm: 'Private Limited Company',
      vatRegistered: true, vatNumber: 'GB999999973', companyRegistrationNumber: '12345678',
      taxId: null, fiscalYearStartMonth: 1, fiscalYearStartDay: 1, reportingTimezone: 'Europe/London',
      isDefault: true, archivedAt: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
    },
    {
      id: czEntityId, organizationId: issuerIds.organizationId, teamId: issuerIds.teamId,
      slug: 'unlikeotherai-cz', bookKey: 'entity:unlikeotherai-cz', name: 'UnlikeOtherAI s.r.o.',
      legalName: 'UnlikeOtherAI s.r.o.', entityKind: 'company',
      countryCode: 'CZ', currency: 'CZK', legalForm: 's.r.o.',
      vatRegistered: true, vatNumber: 'CZ27082440', companyRegistrationNumber: '27082440',
      taxId: null, fiscalYearStartMonth: 1, fiscalYearStartDay: 1, reportingTimezone: 'Europe/Prague',
      isDefault: false, archivedAt: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
    },
  ],
  defaultEntityId: ukEntityId,
}

const blockedApi = Object.fromEntries(['get', 'getPage', 'post', 'postPage', 'put', 'patch', 'delete']
  .map(key => [key, (path?: string) => {
    if (multiEntityMode && key === 'get' && path === '/api/v1/finance/entities') {
      return Promise.resolve(mockEntitiesResponse)
    }
    return Promise.reject(new Error('The issuer fixture forbids network API calls'))
  }])) as unknown as ApiClient

function MultiEntityIssuerHarness() {
  const { activeEntityId } = useActiveFinanceEntity()
  const activeGateway = activeEntityId === czEntityId ? czFixture.gateway : ukFixture.gateway
  return <FinanceNativeIssuerPage gateway={activeGateway} />
}

const pageElement = multiEntityMode
  ? <ActiveFinanceEntityProvider><MultiEntityIssuerHarness /></ActiveFinanceEntityProvider>
  : <FinanceNativeIssuerPage gateway={fixture.gateway} />

const router = createMemoryRouter([{ element: <NavigationFixtureFrame />, children: [
  { path: '/finance/live/issuer', element: pageElement },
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
