import { createRoot } from 'react-dom/client'
import { createHashRouter, Outlet, RouterProvider, useParams } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { FinanceCashAreaSchema } from '@nessie/schemas/finance-cash'
import { makeMe } from '../live-entitlements/data'
import { NavigationFixtureFrame } from '../support/NavigationFixtureFrame'
import { BankWorkspace } from '../../src/components/features/finance/bank/BankWorkspace'
import { CashWorkspace } from '../../src/components/features/finance/cash/CashWorkspace'
import { FinanceEntityStrip } from '../../src/components/features/finance/entities/FinanceEntityStrip'
import { GeneralLedgerWorkspace } from '../../src/components/features/finance/general-ledger/GeneralLedgerWorkspace'
import { ConnectedFinanceNativeProvider } from '../../src/components/features/finance/native-summary/ConnectedFinanceNativeProvider'
import { PageBody } from '../../src/components/shared/PageBody'
import { initializeLocalization } from '../../src/i18n/i18n'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { LeaveGuardProvider } from '../../src/providers/LeaveGuardProvider'
import '../../src/styles.css'
import '../../src/components/features/finance/finance-controls.css'

// A team that keeps books for two businesses, behind the same provider the Finance pages use. Every
// address the pages ask for is kept, so the run can say which business each one named.
if (!import.meta.env.DEV || !['localhost', '127.0.0.1'].includes(location.hostname)) throw Error('Local fixture only')
const me = makeMe()
me.user.superAdmin = true
const scope = { organizationId: me.context.organizationId, teamId: me.context.teamId }
activateTeamContent({ apiOrigin: location.origin, userId: me.user.id, ...scope })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const today = '2026-11-03'
const businesses = ['Cedar Studio', 'North Harbour Restoration'].map((name, index) => ({
  ...scope, id: index ? '25b7cd8e-9a4d-4e15-b265-aac0315879d3' : me.user.id, name, legalName: name,
  slug: 'office-' + index, bookKey: 'office-' + index, entityKind: 'company', countryCode: 'GB', currency: 'GBP',
  legalForm: null, companyRegistrationNumber: null, taxId: null, vatNumber: null, vatRegistered: false,
  fiscalYearStartMonth: 1, fiscalYearStartDay: 1, reportingTimezone: 'Europe/London', isDefault: !index,
  archivedAt: null, createdAt: today + 'T00:00:00Z', updatedAt: today + 'T00:00:00Z',
}))
const requests: string[] = []
Object.assign(window, { __financeBusinesses: { requests, second: businesses[1]!.id } })

const client = { get: async (path: string) => {
  requests.push(path)
  const { pathname, searchParams: params } = new URL(path, location.origin)
  if (pathname.endsWith('/entities')) return { ...scope, entities: businesses, defaultEntityId: me.user.id }
  if (pathname === '/api/v1/finance/cash') return { ...scope, area: params.get('area'), read: true, write: true,
    reconcile: true, preferredCurrency: 'GBP', page: 1, total: 0, rows: [] }
  if (pathname.endsWith('/labels')) return { ...scope, write: true, labels: [] }
  if (pathname.endsWith('/overview')) return { ...scope, balances: [], through: today }
  if (pathname.endsWith('/general-ledger')) return { ...scope, today, canWrite: false, canClose: false, accounts: [],
    book: { id: me.user.id, currency: 'GBP', opensOn: '2026-01-01', closedThrough: null, throughSequence: '200' } }
  if (pathname.endsWith('/history')) return { ...scope, rows: [], throughSequence: '200', next: null }
  if (pathname.endsWith('/operations/capability')) return { ...scope, available: true }
  if (pathname.endsWith('/sources')) return { ...scope, rows: [], next: null }
  if (pathname.endsWith('proposals')) return []
  // Anything else is still recorded above, which is what the run checks.
  throw Error('Unsupported fixture read ' + pathname)
} } as ApiClient

const Books = () => <ConnectedFinanceNativeProvider><Outlet /></ConnectedFinanceNativeProvider>
const CashList = () => {
  const { cashArea } = useParams()
  return cashArea === 'reconciliation' ? <BankWorkspace /> : <CashWorkspace area={FinanceCashAreaSchema.parse(cashArea)} />
}
const router = createHashRouter([{ element: <LeaveGuardProvider><NavigationFixtureFrame /></LeaveGuardProvider>, children: [
  { element: <Books />, children: [
    { path: '/finance/live', element: <PageBody><FinanceEntityStrip /></PageBody> },
    { path: '/finance/live/cash/:cashArea', element: <CashList /> },
    { path: '/finance/live/general-ledger/:ledgerArea', element: <GeneralLedgerWorkspace /> },
  ] },
] }])
await initializeLocalization()
createRoot(document.getElementById('root')!).render(<AuthSessionContext.Provider value={{ me } as AuthSessionContextValue}>
  <QueryClientProvider client={queries}>
    <ApiClientProvider client={client}>
      <RouterProvider router={router} />
    </ApiClientProvider>
  </QueryClientProvider>
</AuthSessionContext.Provider>)
