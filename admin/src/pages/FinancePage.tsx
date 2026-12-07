import { FinanceSettingsRedirect } from '../navigation/FinanceSettingsRedirect'
import { z } from 'zod'
import { FinanceCashAreaSchema } from '@nessie/schemas/finance-cash'
import { BankWorkspace } from '../components/features/finance/bank/BankWorkspace'
import { UnpaidBills } from '../components/features/finance/payables/UnpaidBills'
import { unpaidBillsPath } from '../facades/finance-payables/model'
import { MonthlyAccountantPackage } from '../components/features/finance/cash/MonthlyAccountantPackage'
import { CashListEditor } from '../components/features/finance/cash/CashListEditor'
import { CashWorkspace } from '../components/features/finance/cash/CashWorkspace'
import { CashTemplates } from '../components/features/finance/cash/CashTemplates'
import { CashSchedules } from '../components/features/finance/cash/CashSchedules'
import { CashOperationLookup } from '../components/features/finance/cash/CashOperationLookup'
import { ConnectedFinanceNativeProvider } from '../components/features/finance/native-summary/ConnectedFinanceNativeProvider'
import { FinanceDraftInventory } from '../components/features/finance/drafts/FinanceDraftInventory'
import { FinanceDraftEditor } from '../components/features/finance/drafts/FinanceDraftEditor'
import { useLocation, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FinancePreviewPage } from './FinancePreviewPage'
import { FinanceLiveHelp } from '../components/features/finance/help/FinanceLiveHelp'
import { FinanceLiveClients } from '../components/features/finance/live/FinanceLiveClients'
import { ClientFinanceContext } from '../components/features/finance/live/ClientFinanceContext'
import { FinanceClientState } from '../components/features/finance/live/FinanceClientState'
import { useFinanceClientAdmission } from '../facades/finance-clients/hooks'
import { financeRouteReference } from '../facades/finance-clients/model'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { PageBody } from '../components/shared/PageBody'
import { FinanceNativeHome } from '../components/features/finance/native-summary/FinanceNativeHome'
import { FinanceNativeRoute } from '../components/features/finance/native-summary/FinanceNativeRoute'
import { FinanceNativeIssueDoorway } from '../components/features/finance/native-summary/FinanceNativeIssueDoorway'
import { GeneralLedgerWorkspace } from '../components/features/finance/general-ledger/GeneralLedgerWorkspace'
import { generalLedgerPath } from '../facades/finance-general-ledger'
import { Icon } from '../components/primitives/icons'
import { useOpenRoute } from '../navigation/useOpenRoute'

const FinancePageContent = () => {
  const params = useParams()
  const { pathname } = useLocation()
  const { t } = useTranslation('finance')
  const admission = useFinanceClientAdmission()
  const open = useOpenRoute()
  if (pathname === '/finance/live/issuer') return <FinanceSettingsRedirect section="issuer" />
  if (pathname === '/finance/live/cash/preferences') return <FinanceSettingsRedirect section="reporting" />
  if (pathname === generalLedgerPath + '/accounts/new') return <FinanceSettingsRedirect section="ledger" add="account" />
  if (pathname === '/finance' || pathname === '/finance/live') return <FinanceNativeHome />
  if (pathname === '/finance/live/month-end') return <MonthlyAccountantPackage key={admission.identity} />
  if (pathname === generalLedgerPath || pathname.startsWith(generalLedgerPath + '/'))
    return <GeneralLedgerWorkspace key={admission.identity + (params.journalId ?? 'ledger-views')} />
  if (pathname === unpaidBillsPath) return <UnpaidBills key={admission.identity} />
  if (params.cashArea === 'operations' && !params.cashRecordId) return <CashOperationLookup key={admission.identity} />
  if (params.cashAction) return <CashListEditor key={admission.identity + pathname} />
  const cash = FinanceCashAreaSchema.safeParse(params.cashArea)
  if (cash.success && cash.data === 'templates') return <CashTemplates
    key={admission.identity + (params.cashRecordId ?? '')} recordId={params.cashRecordId} />
  if (cash.success && cash.data === 'schedules') return <CashSchedules
    key={admission.identity + (params.cashRecordId ?? '')} recordId={params.cashRecordId} />
  if (cash.success && cash.data === 'reconciliation') return <BankWorkspace
    key={admission.identity} recordId={params.cashRecordId} />
  if (cash.success) return <CashWorkspace key={JSON.stringify([admission.identity, cash.data, params.cashRecordId])}
    area={cash.data} recordId={params.cashRecordId} />
  const nativeDocuments = /^\/finance\/live\/(?:invoices|credits)(?:\/preparations(?:\/[^/]+)?|\/[^/]+)?$/
  if (nativeDocuments.test(pathname) || /^\/finance\/live\/(?:issuer|settlements(?:\/[^/]+)?)$/.test(pathname))
    return <FinanceNativeRoute />
  const draftInventory = pathname === '/finance/live/drafts'
  const draftDetail = pathname.startsWith('/finance/live/drafts/') && pathname.split('/').length === 5
  if (draftInventory) return <FinanceDraftInventory key={admission.identity} />
  if (draftDetail) return z.string().uuid().safeParse(params.draftId).success ? <FinanceDraftEditor
    key={admission.identity + params.draftId} id={params.draftId!}
    renderIssueAction={record => <FinanceNativeIssueDoorway draftId={record.id} />} />
    : <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader title={t('drafts.editorTitle')} onBack={() => { void open('/finance/live/drafts') }} />
      <PageBody><FinanceClientState state="invalid_route" /></PageBody>
    </div>
  const picker = pathname === '/finance/live/clients'
  const reference = financeRouteReference(params, admission.organizationId, admission.teamId)
  if (picker && admission.enabled) return <FinanceLiveClients key={admission.identity} />
  const exact = pathname.startsWith('/finance/live/clients/') && pathname.split('/').length === 9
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
  const { pathname } = useLocation()
  const { t: summary } = useTranslation('financeNativeSummary')
  const open = useOpenRoute()
  const live = pathname === '/finance' || pathname === '/finance/live' || pathname.startsWith('/finance/live/')
  return live ? <ConnectedFinanceNativeProvider>
    <FinanceLiveHelp><FinancePageContent /></FinanceLiveHelp>
  </ConnectedFinanceNativeProvider> : <div className="flex h-full min-h-0 flex-col">
    <aside className="flex items-center justify-between gap-3 border-b border-[color:var(--border)] px-4 py-2 text-sm">
      <span>{summary('demo')}</span>
      <button type="button" className="admin-button admin-button-secondary" onClick={() => { void open('/finance') }}>
        {summary('returnToFinance')}
      </button>
    </aside>
    <div className="min-h-0 flex-1"><FinancePreviewPage /></div>
  </div>
}
