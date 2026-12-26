import '../components/features/finance/finance-controls.css'
import '../components/features/finance/finance-date-input.css'
import { lazy, Suspense } from 'react'
import { useLocation, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { FinanceCashAreaSchema } from '@nessie/schemas/finance-cash'
import { Icon } from '../components/primitives/icons'
import { Skeleton } from '../components/primitives/Skeleton'
import { PageBody } from '../components/shared/PageBody'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { FinanceClientState } from '../components/features/finance/live/FinanceClientState'
import { ConnectedFinanceNativeProvider } from '../components/features/finance/native-summary/ConnectedFinanceNativeProvider'
import { FinanceLiveHelp } from '../components/features/finance/help/FinanceLiveHelp'
import { FinanceTermsGate } from '../components/features/finance/terms/FinanceTermsGate'
import { useActiveFinanceEntity } from '../facades/finance-entities/active-entity'
import { useFinanceClientAdmission } from '../facades/finance-clients/hooks'
import { financeRouteReference } from '../facades/finance-clients/model'
import { generalLedgerPath } from '../facades/finance-general-ledger'
import { unpaidBillsPath } from '../facades/finance-payables/model'
import { FinanceSettingsRedirect } from '../navigation/FinanceSettingsRedirect'
import { useOpenRoute } from '../navigation/useOpenRoute'

const OwnPayslipPage = lazy(() =>
  import('../components/features/finance/employee/OwnPayslipPage').then((m) => ({ default: m.OwnPayslipPage })))
const EmployeeFinancePage = lazy(() =>
  import('../components/features/finance/employee/EmployeeFinancePage').then((m) => ({ default: m.EmployeeFinancePage })))
const BankWorkspace = lazy(() =>
  import('../components/features/finance/bank/BankWorkspace').then((m) => ({ default: m.BankWorkspace })))
const UnpaidBills = lazy(() =>
  import('../components/features/finance/payables/UnpaidBills').then((m) => ({ default: m.UnpaidBills })))
const MonthlyAccountantPackage = lazy(() =>
  import('../components/features/finance/cash/MonthlyAccountantPackage').then((m) => ({ default: m.MonthlyAccountantPackage })))
const FinanceComplianceDashboard = lazy(() =>
  import('../components/features/finance/compliance/FinanceComplianceDashboard')
    .then((m) => ({ default: m.FinanceComplianceDashboard })))
const CashListEditor = lazy(() =>
  import('../components/features/finance/cash/CashListEditor').then((m) => ({ default: m.CashListEditor })))
const CashWorkspace = lazy(() =>
  import('../components/features/finance/cash/CashWorkspace').then((m) => ({ default: m.CashWorkspace })))
const CashTemplates = lazy(() =>
  import('../components/features/finance/cash/CashTemplates').then((m) => ({ default: m.CashTemplates })))
const CashSchedules = lazy(() =>
  import('../components/features/finance/cash/CashSchedules').then((m) => ({ default: m.CashSchedules })))
const CashOperationLookup = lazy(() =>
  import('../components/features/finance/cash/CashOperationLookup').then((m) => ({ default: m.CashOperationLookup })))
const FinanceDraftInventory = lazy(() =>
  import('../components/features/finance/drafts/FinanceDraftInventory').then((m) => ({ default: m.FinanceDraftInventory })))
const FinanceDraftEditor = lazy(() =>
  import('../components/features/finance/drafts/FinanceDraftEditor').then((m) => ({ default: m.FinanceDraftEditor })))
const FinanceLiveClients = lazy(() =>
  import('../components/features/finance/live/FinanceLiveClients').then((m) => ({ default: m.FinanceLiveClients })))
const ClientFinanceContext = lazy(() =>
  import('../components/features/finance/live/ClientFinanceContext').then((m) => ({ default: m.ClientFinanceContext })))
const FinanceNativeHome = lazy(() =>
  import('../components/features/finance/native-summary/FinanceNativeHome').then((m) => ({ default: m.FinanceNativeHome })))
const FinanceInvoiceInventory = lazy(() =>
  import('../components/features/finance/native-summary/FinanceInvoiceInventory').then((m) => ({ default: m.FinanceInvoiceInventory })))
const FinanceNativeRoute = lazy(() =>
  import('../components/features/finance/native-summary/FinanceNativeRoute').then((m) => ({ default: m.FinanceNativeRoute })))
const FinanceNativeIssueDoorway = lazy(() =>
  import('../components/features/finance/native-summary/FinanceNativeIssueDoorway').then((m) => ({ default: m.FinanceNativeIssueDoorway })))
const GeneralLedgerWorkspace = lazy(() =>
  import('../components/features/finance/general-ledger/GeneralLedgerWorkspace').then((m) => ({ default: m.GeneralLedgerWorkspace })))

const routeFallback = <Skeleton className="p-6" variant="detail" />

const FinancePageContent = () => {
  const params = useParams()
  const { pathname } = useLocation()
  const { t } = useTranslation('finance')
  const { t: summary } = useTranslation('financeNativeSummary')
  const { t: shell } = useTranslation('shell')
  const admission = useFinanceClientAdmission()
  const { bookEntityId } = useActiveFinanceEntity()
  // Another business is another set of books: nothing typed or opened for one may stay for the next.
  const books = JSON.stringify([admission.identity, bookEntityId])
  const open = useOpenRoute()
  if (pathname === '/finance/live/issuer') return <FinanceSettingsRedirect section="issuer" />
  if (pathname === '/finance/live/cash/preferences') return <FinanceSettingsRedirect section="reporting" />
  if (pathname === generalLedgerPath + '/accounts/new') return <FinanceSettingsRedirect section="ledger" add="account" />
  if (pathname === '/finance' || pathname === '/finance/live') return <FinanceNativeHome key={admission.identity} />
  if (pathname === '/finance/live/month-end') return <MonthlyAccountantPackage key={books} />
  if (pathname === '/finance/live/compliance') return <FinanceComplianceDashboard key={admission.identity} />
  if (pathname === generalLedgerPath || ['accounts', 'history', 'sources', 'close'].includes(params.ledgerArea ?? '') || params.journalId)
    return <GeneralLedgerWorkspace key={books + (params.journalId ?? 'ledger-views')} />
  if (pathname === unpaidBillsPath) return <UnpaidBills key={books} />
  if (params.cashArea === 'operations' && !params.cashRecordId) return <CashOperationLookup key={books} />
  if (params.cashAction) return <CashListEditor key={books + pathname} />
  const cash = FinanceCashAreaSchema.safeParse(params.cashArea)
  if (cash.success && cash.data === 'templates') return <CashTemplates
    key={books + (params.cashRecordId ?? '')} recordId={params.cashRecordId} />
  if (cash.success && cash.data === 'schedules') return <CashSchedules
    key={books + (params.cashRecordId ?? '')} recordId={params.cashRecordId} />
  if (cash.success && cash.data === 'reconciliation') return <BankWorkspace
    key={books} recordId={params.cashRecordId} />
  if (cash.success) return <CashWorkspace key={JSON.stringify([books, cash.data, params.cashRecordId])}
    area={cash.data} recordId={params.cashRecordId} />
  const nativeDocuments = /^\/finance\/live\/(?:invoices|credits)(?:\/preparations(?:\/[^/]+)?|\/[^/]+)?$/
  if (pathname === '/finance/live/invoices') return <FinanceInvoiceInventory key={admission.identity} />
  if (nativeDocuments.test(pathname) || /^\/finance\/live\/(?:issuer|settlements(?:\/[^/]+)?)$/.test(pathname))
    return <FinanceNativeRoute />
  const draftInventory = pathname === '/finance/live/drafts'
  const draftDetail = pathname.startsWith('/finance/live/drafts/') && pathname.split('/').length === 5
  if (draftInventory) return <FinanceDraftInventory key={admission.identity} />
  if (draftDetail) return z.string().uuid().safeParse(params.draftId).success ? <FinanceDraftEditor
    key={admission.identity + params.draftId} id={params.draftId!}
    renderIssueAction={record => (
      <Suspense fallback={null}><FinanceNativeIssueDoorway draftId={record.id} /></Suspense>
    )} />
    : <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader title={t('drafts.editorTitle')} onBack={() => { void open('/finance/live/drafts') }} />
      <PageBody><FinanceClientState state="invalid_route" /></PageBody>
    </div>
  const picker = pathname === '/finance/live/clients'
  const reference = financeRouteReference(params, admission.organizationId, admission.teamId)
  if (picker && admission.enabled) return <FinanceLiveClients key={admission.identity} />
  const exact = pathname.startsWith('/finance/live/clients/') && pathname.split('/').length === 9
  if (!exact && !picker) return <div className="flex h-full min-h-0 flex-col" data-finance-live="not-found">
    <ScreenHeader title={t('title')} onBack={() => { void open('/finance') }} />
    <PageBody><p role="status">{summary('pageMissing')}</p>
      <button type="button" className="admin-button admin-button-secondary min-h-11 self-start"
        onClick={() => { void open('/finance') }}>{shell('navigation.parents.backFinance')}</button>
    </PageBody>
  </div>
  return <div className="flex h-full min-h-0 min-w-0 flex-col" data-finance-live={picker ? 'picker' : 'context'}>
    <ScreenHeader title={t(picker ? 'live.chooseClient' : 'live.clientFinance')}
      leading={<Icon name="credits" size="lg" />}
      onBack={() => { void open(picker ? '/finance' : '/finance/live/clients') }} />
    <PageBody className="[overflow-wrap:anywhere]">
      {!admission.enabled ? <p role="status">{t('live.unavailable')}</p>
        : exact && reference ? <ClientFinanceContext key={JSON.stringify([admission.identity, reference])}
          reference={reference} /> : <FinanceClientState state="invalid_route" />}
    </PageBody>
  </div>
}

export const FinancePage = () => {
  const { pathname, search } = useLocation()
  const employeeScope = useFinanceClientAdmission()
  if (pathname.startsWith('/finance/live/me/payslips/')) {
    return <FinanceTermsGate>
      <Suspense fallback={routeFallback}><OwnPayslipPage key={employeeScope.identity + pathname} /></Suspense>
    </FinanceTermsGate>
  }
  if (pathname === '/finance/live/me' || pathname.startsWith('/finance/live/me/receipts/')) {
    return <FinanceTermsGate>
      <Suspense fallback={routeFallback}><EmployeeFinancePage key={employeeScope.identity + pathname} /></Suspense>
    </FinanceTermsGate>
  }
  if (pathname === '/finance/live/cash/receipts' && new URLSearchParams(search).get('tab') === 'review') {
    return <FinanceTermsGate>
      <ConnectedFinanceNativeProvider>
        <Suspense fallback={routeFallback}>
          <EmployeeFinancePage key={employeeScope.identity + search} staff />
        </Suspense>
      </ConnectedFinanceNativeProvider>
    </FinanceTermsGate>
  }
  return <FinanceTermsGate>
    <ConnectedFinanceNativeProvider>
      <FinanceLiveHelp>
        <Suspense fallback={routeFallback}><FinancePageContent /></Suspense>
      </FinanceLiveHelp>
    </ConnectedFinanceNativeProvider>
  </FinanceTermsGate>
}
