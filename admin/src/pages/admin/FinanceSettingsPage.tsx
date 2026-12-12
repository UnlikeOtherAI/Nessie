import '../../components/features/finance/finance-controls.css'
import '../../components/features/finance/finance-date-input.css'
import { useLocation, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { lazyDoorway } from '../../lib/lazy-doorway'
import { ConnectedFinanceNativeProvider } from '../../components/features/finance/native-summary/ConnectedFinanceNativeProvider'
import { useFinanceNativeIntegration } from '../../components/features/finance/native-summary/integration'
import { FinanceLiveHelp } from '../../components/features/finance/help/FinanceLiveHelp'
import { LedgerAccountForm, LedgerDrafts, LedgerSetupForm } from '../../components/features/finance/general-ledger/LedgerForms'
import { useGeneralLedger } from '../../facades/finance-general-ledger'
import { useFinancePageAdmission } from '../../facades/finance-page-read'
import { financeSettingsPayrollOrigin, financeSettingsTabs } from '../../navigation/finance-settings-paths'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useTabParam } from '../../navigation/useTabParam'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { PageBody } from '../../components/shared/PageBody'
import { TabBar } from '../../components/primitives/TabBar'
import { Icon } from '../../components/primitives/icons'

const FinanceNativeIssuerPage = lazyDoorway(
  () => import('../../components/features/finance/native-issuer')
    .then((module) => ({ default: module.FinanceNativeIssuerPage })),
)
const PayrollAccess = lazyDoorway(
  () => import('../../components/features/finance/payroll-setup/PayrollAccess')
    .then((module) => ({ default: module.PayrollAccess })),
)
const PayrollSetupPanel = lazyDoorway(() => import('../../components/features/finance/payroll-setup/PayrollSetupPanel'))
const BankConnections = lazyDoorway(
  () => import('../../components/features/finance/bank/BankConnections')
    .then((module) => ({ default: module.BankConnections })),
)
const CashReportingPreferences = lazyDoorway(
  () => import('../../components/features/finance/cash/CashReportingPreferences')
    .then((module) => ({ default: module.CashReportingPreferences })),
)
const CashLabelPreferences = lazyDoorway(
  () => import('../../components/features/finance/cash/CashLabelPreferences')
    .then((module) => ({ default: module.CashLabelPreferences })),
)
const FinanceTeamAccess = lazyDoorway(
  () => import('../../components/features/finance/FinanceTeamAccess')
    .then((module) => ({ default: module.FinanceTeamAccess })),
)

function LedgerSettings() {
  const { t } = useTranslation('finance')
  const query = useGeneralLedger()
  const [params, setParams] = useSearchParams()
  const editing = params.get('add') === 'account'
  const setEditing = (next: boolean) => setParams(current => {
    const value = new URLSearchParams(current)
    if (next) value.set('add', 'account')
    else value.delete('add')
    return value
  }, { replace: true })
  if (query.isError) return <div role="alert" className="grid justify-items-start gap-2">
    <p>{t('cash.unavailable')}</p><button type="button" className="admin-button admin-button-secondary min-h-11"
      onClick={query.refetch}>{t('cash.retry')}</button>
  </div>
  const data = query.data
  if (!data || !query.canUse()) return <p role="status">{t('cash.loading')}</p>
  return <LedgerDrafts>{data.book ? <section className="grid justify-items-start gap-3">
    <dl className="flex flex-wrap gap-x-8 gap-y-3">
      <div><dt className="text-sm text-[color:var(--tx2)]">{t('ledger.currency')}</dt><dd>{data.book.currency}</dd></div>
      <div><dt className="text-sm text-[color:var(--tx2)]">{t('ledger.opensOn')}</dt><dd>{data.book.opensOn}</dd></div>
    </dl>
    {data.canWrite && (editing ? <LedgerAccountForm canUse={query.canUse}
      onSaved={() => { setEditing(false); query.refetch() }} />
      : <button type="button" className="admin-button admin-button-secondary min-h-11" onClick={() => setEditing(true)}>{t('ledger.addAccount')}</button>)}
  </section> : <><p>{t('ledger.setupHelp')}</p>{data.canWrite
    ? <LedgerSetupForm today={data.today} canUse={query.canUse} onSaved={query.refetch} />
    : <p>{t('ledger.errors.denied')}</p>}</>}</LedgerDrafts>
}
function SettingsContent() {
  const { t } = useTranslation('finance')
  const { issuer } = useFinanceNativeIntegration()
  const { enabled, identity } = useFinancePageAdmission()
  const { pathname, state } = useLocation()
  const open = useOpenRoute()
  const [section, setSection] = useTabParam('section', financeSettingsTabs, 'banks',
    { clears: ['tab', 'ratePage', 'rateFrom', 'rateTo', 'rateDate', 'proposal', 'bankReturn', 'add', 'employer'] })
  return <div className="flex h-full min-h-0 min-w-0 flex-col" data-nessie-private>
    <ScreenHeader title={t('bankSettings.settings')} leading={<Icon name="settings" size="lg" />}
      onBack={() => { void open(financeSettingsPayrollOrigin(state) ?? '/admin', { replace: true }) }} />
    <PageBody>{enabled ? <>
      <TabBar ariaLabel={t('bankSettings.settings')} value={section} touchTarget role="tablist" idPrefix="finance-settings" onChange={setSection}
        items={financeSettingsTabs.map(value => ({ value, label: t('bankSettings.tabs.' + value) }))} />
      <div key={identity + pathname + section} role="tabpanel" id={'finance-settings-tabpanel-' + section}
        aria-labelledby={'finance-settings-tab-' + section} className="grid min-w-0 gap-4">
        {section === 'access' && <><FinanceTeamAccess /><PayrollAccess /></>}
        {section === 'banks' && <BankConnections />}
        {section === 'reporting' && <CashReportingPreferences />}
        {section === 'labels' && <CashLabelPreferences />}
        {section === 'issuer' && <FinanceNativeIssuerPage {...issuer} embedded />}
        {(section === 'payroll' || section === 'employers') && <PayrollSetupPanel section={section}/>}
        {section === 'ledger' && <LedgerSettings />}
      </div>
    </> : <p role="status">{t('cash.denied')}</p>}</PageBody>
  </div>
}
export function FinanceSettingsPage() {
  return <ConnectedFinanceNativeProvider>
    <FinanceLiveHelp><SettingsContent /></FinanceLiveHelp>
  </ConnectedFinanceNativeProvider>
}
