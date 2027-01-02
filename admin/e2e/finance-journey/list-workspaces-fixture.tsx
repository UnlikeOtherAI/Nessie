import { createRoot } from 'react-dom/client'
import { createHashRouter, RouterProvider, useParams } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { FinanceCashAreaSchema } from '@nessie/schemas/finance-cash'
import { makeMe } from '../live-entitlements/data'
import { LeaveGuardProvider } from '../../src/providers/LeaveGuardProvider'
import { NavigationFixtureFrame } from '../support/NavigationFixtureFrame'
import { CashListEditor } from '../../src/components/features/finance/cash/CashListEditor'
import { CashWorkspace } from '../../src/components/features/finance/cash/CashWorkspace'
import { BankWorkspace } from '../../src/components/features/finance/bank/BankWorkspace'
import { GeneralLedgerWorkspace } from '../../src/components/features/finance/general-ledger/GeneralLedgerWorkspace'
import { CashRecoveryAttention } from '../../src/components/features/finance/cash/CashRecoveryAttention'
import { CashOperationLookup } from '../../src/components/features/finance/cash/CashOperationLookup'
import { FinanceComplianceDashboard } from '../../src/components/features/finance/compliance/FinanceComplianceDashboard'
import { FinanceEntityStrip } from '../../src/components/features/finance/entities/FinanceEntityStrip'
import { PayrollPeople } from '../../src/components/features/finance/payroll/People'
import type { PayrollSession } from '../../src/components/features/finance/payroll/shared'
import { ActiveFinanceEntityProvider } from '../../src/facades/finance-entities/active-entity'
import { PageBody } from '../../src/components/shared/PageBody'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'
import '../../src/components/features/finance/finance-controls.css'

if (!import.meta.env.DEV || !['localhost', '127.0.0.1'].includes(location.hostname)) throw Error('Local fixture only')
const me = makeMe()
me.user.superAdmin = true
const scope = { organizationId: me.context.organizationId, teamId: me.context.teamId }
activateTeamContent({ apiOrigin: location.origin, userId: me.user.id, ...scope })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const today = '2026-11-03'
const operations = [
  { key: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0001', id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0001',
    committedAt: '2025-05-06T12:00:00Z', title: 'Workshop cash' },
  { key: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0002', id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0002',
    committedAt: '2026-05-06T12:00:00Z', title: 'Office cash' },
]
const ukVat = new URLSearchParams(location.search).has('uk-vat')
const businesses = ['Cedar Studio', 'North Harbour Restoration and Conservation'].map((name, index) => ({
  ...scope, id: index ? '25b7cd8e-9a4d-4e15-b265-aac0315879d3' : me.user.id, name, legalName: name, slug: 'office-' + index,
  bookKey: 'office-' + index, entityKind: 'company', countryCode: 'GB', currency: 'GBP', legalForm: null,
  companyRegistrationNumber: null, taxId: null, vatNumber: null, vatRegistered: ukVat, fiscalYearStartMonth: 1,
  fiscalYearStartDay: 1, reportingTimezone: 'Europe/London', isDefault: !index, archivedAt: null,
  createdAt: today + 'T00:00:00Z', updatedAt: today + 'T00:00:00Z',
}))
const payroll = {
  home: { ...scope, employers: businesses, allowedCommands: ['employee'],
    employees: businesses.map(({ id }, index) => ({
      id, employerId: id, employeeNumber: 'P00' + index, payslipName: index ? 'Leon Gray' : 'Jo Reed',
      terms: [{ jobTitle: index ? 'Operations manager' : 'Designer' }],
    })) },
  canUse: () => true, refresh: () => {},
} as unknown as PayrollSession
// The one deadline, holding what it was last told so a press is read back.
let calendarEntity = ''
let submittedAt: string | null = null
const deadline = () => ({
  ...scope, id: me.user.id, entityId: calendarEntity,
  entityName: businesses.find(entity => entity.id === calendarEntity)?.name,
  currency: 'GBP', category: 'vat', obligationCode: ukVat ? 'gb_vat_mtd' : 'vat', cadence: 'quarterly', periodKey: '2026-Q3',
  periodStart: '2026-07-01', periodEnd: '2026-09-30', exportDialect: null, source: 'statutory_seed',
  adjustedBy: null, adjustmentReason: null, nextReminderAt: null, lastRemindedAt: null,
  submittedAt, submissionReference: null, notes: null,
  createdAt: today + 'T00:00:00Z', updatedAt: today + 'T00:00:00Z',
  title: 'Quarterly VAT return', countryCode: 'GB', authority: 'HMRC', status: submittedAt ? 'submitted' : 'overdue',
  exportFormat: ukVat ? 'json' : 'xml', daysRemaining: ukVat ? -4 : -2, dueDate: ukVat ? '2026-11-07' : '2026-11-01',
  statutoryDueDate: ukVat ? '2026-11-07' : '2026-11-01',
  reminderDaysBefore: [7],
})
let paymentPending = false
let paymentSubmittedAt: string | null = null
const payment = () => ({
  ...deadline(), id: businesses[1]!.id, obligationCode: 'gb_vat_payment', title: 'UK VAT payment',
  status: paymentSubmittedAt ? 'submitted' : 'overdue', submittedAt: paymentSubmittedAt,
})
const client = { post: async (path: string, body: unknown) => {
  if (ukVat && path.endsWith('/entities/' + calendarEntity + '/obligations/seed')) {
    const request = body as { gbVatSchedule?: string; taxYear?: number }
    if (request.gbVatSchedule === 'monthly' && request.taxYear === 2026) {
      throw new ApiClientError('Existing VAT reminders', 'FINANCE_UK_VAT_HISTORY', 409)
    }
    throw Error('Unexpected UK VAT schedule')
  }
  if (!path.endsWith('/compliance/obligations')) throw Error('Unsupported fixture write ' + path)
  throw new ApiClientError('Deadline receipt unavailable', undefined, 502)
}, patch: async (path: string, body: unknown) => {
  if (ukVat && path.endsWith('/compliance/obligations/' + businesses[1]!.id)) {
    paymentSubmittedAt = (body as { status?: string }).status === 'submitted' ? today + 'T00:00:00Z' : null
    return payment()
  }
  if (!path.endsWith('/compliance/obligations/' + me.user.id)) throw Error('Unsupported fixture write ' + path)
  if ((body as { adjustedBy?: string }).adjustedBy === 'manual') {
    throw new ApiClientError('Conflicting deadline', 'FINANCE_COMPLIANCE_CONFLICT', 409)
  }
  if ((body as { gbVatPaymentPending?: boolean }).gbVatPaymentPending) paymentPending = true
  submittedAt = (body as { status?: string }).status === 'submitted' ? today + 'T00:00:00Z' : null
  return deadline()
}, get: async (path: string) => {
  const { pathname, searchParams: params } = new URL(path, location.origin)
  const area = params.get('area')
  if (pathname.endsWith('/entities')) return { ...scope, entities: businesses, defaultEntityId: me.user.id }
  if (pathname.endsWith('/compliance/dashboard')) {
    calendarEntity = params.get('entityId') ?? ''
    return {
      ...scope, asOfDate: today, monitors: [], recentChanges: [],
      obligations: calendarEntity ? [deadline(), ...(paymentPending ? [payment()] : [])] : [],
      summary: { overdueCount: calendarEntity && !submittedAt ? 1 : 0, dueWithin30DaysCount: 0, upcomingCount: 0,
        submittedCount: submittedAt ? 1 : 0, activeMonitorsCount: 0, unacknowledgedChangesCount: 0 },
    }
  }
  if (pathname.endsWith('/compliance/catalogue')) return { countries: [
    { countryCode: 'GB', countryName: 'United Kingdom', currency: 'GBP', taxAuthority: 'HMRC', exports: [], registers: [] },
    { countryCode: 'DE', countryName: 'Germany', currency: 'EUR', taxAuthority: 'BZSt', exports: [], registers: [] },
  ].filter(row => !params.get('countryCode') || params.get('countryCode') === row.countryCode) }
  if (pathname === '/api/v1/finance/cash') {
    const account = operations.find(item => item.id === params.get('accountId'))
    const status = params.get('receiptStatus')
    const selectedReceiptStatus = status === 'auto' ? 'unposted' : status
    return { ...scope, area, read: true, write: true, reconcile: true, preferredCurrency: 'GBP', page: 1,
      total: area === 'receipts' ? 1 : 0, ...(selectedReceiptStatus && { selectedReceiptStatus }),
      ...(account && { selectedAccount: { id: account.id, title: account.title, currency: 'GBP',
        opening: '0.00', amount: '0.00', archived: false } }),
      rows: area === 'receipts' ? [{ id: me.user.id, title: 'Printing', date: today, receiptStatus: selectedReceiptStatus ?? 'posted',
        amount: '9.00', currency: 'GBP' }] : [] }
  }
  if (pathname.endsWith('/labels')) return { ...scope, write: true, labels: [] }
  if (pathname.endsWith('/overview')) return { ...scope, balances: [], through: today }
  if (pathname === '/api/v1/finance/cash/reports') return { ...scope, page: Number(params.get('page')), total: 30,
    sources: [], exports: [], balances: [], totals: [], reporting: null, canExport: false,
    excludedMissingRate: 0, excludedOutOfRange: 0, period: { since: params.get('since'), until: params.get('until') } }
  if (pathname.endsWith('/general-ledger/reports')) return { statement: null }
  if (pathname.endsWith('/general-ledger')) return { ...scope, today, canWrite: false, canClose: false, accounts: [],
    book: { id: me.user.id, currency: 'GBP', opensOn: '2026-01-01', closedThrough: null, throughSequence: '200' } }
  if (pathname.endsWith('/history')) {
    const before = params.get('before')
    return { ...scope, rows: [], throughSequence: '200', next: !before ? '150' : before === '150' ? '100' : null }
  }
  if (pathname.endsWith('/operations/capability')) return { ...scope, available: true }
  if (pathname.startsWith('/api/v1/finance/cash/operations/')) {
    const operation = operations.find(item => pathname === '/api/v1/finance/cash/operations/' + item.key)
    if (!operation) throw new ApiClientError('Unknown operation', undefined, 404)
    return { ...scope, key: operation.key, committedAt: operation.committedAt,
      effect: { action: 'account', target: { kind: 'account', id: operation.id } } }
  }
  if (pathname.endsWith('/sources')) return { ...scope, rows: [], next: null }
  if (pathname.endsWith('proposals')) return []
  throw Error('Unsupported fixture read ' + pathname)
} } as ApiClient
const CashList = () => {
  const { cashArea, cashRecordId } = useParams()
  return cashArea === 'reconciliation' ? <BankWorkspace />
    : <CashWorkspace area={FinanceCashAreaSchema.parse(cashArea)} recordId={cashRecordId} />
}
const router = createHashRouter([{ element: <LeaveGuardProvider><NavigationFixtureFrame /></LeaveGuardProvider>, children: [
  ...['/finance', '/finance/live'].map(path => ({
    path, element: <ActiveFinanceEntityProvider><PageBody><FinanceEntityStrip /></PageBody></ActiveFinanceEntityProvider>,
  })),
  { path: '/finance/live/compliance', element: <FinanceComplianceDashboard /> },
  { path: '/finance/live/payroll/people', element: <PayrollPeople session={payroll} /> },
  { path: '/finance/live/cash/:cashArea', element: <CashList /> },
  { path: '/finance/live/cash/:cashArea/:cashRecordId', element: <CashList /> },
  { path: '/finance/live/cash/:cashArea/edit/:cashAction', element: <CashListEditor /> },
  { path: '/finance/live/cash/operations', element: <CashOperationLookup /> },
  { path: '/finance/live/month-end', element: <CashRecoveryAttention /> },
  { path: '/finance/live/general-ledger/:ledgerArea', element: <GeneralLedgerWorkspace /> },
] }])
await initializeLocalization()
createRoot(document.getElementById('root')!).render(<AuthSessionContext.Provider value={{ me } as AuthSessionContextValue}>
  <QueryClientProvider client={queries}>
    <ApiClientProvider client={client}>
      <RouterProvider router={router} />
    </ApiClientProvider>
  </QueryClientProvider>
</AuthSessionContext.Provider>)
