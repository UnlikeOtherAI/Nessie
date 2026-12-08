import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useCashPage } from '../../facades/finance-cash/api'
import { cashAreaLabel, cashPagePath } from '../../facades/finance-cash/presentation'
import { useFinanceDraftCapabilities } from '../../facades/finance-drafts/reads'
import { generalLedgerPath, useGeneralLedger } from '../../facades/finance-general-ledger'
import { hasNativeAction, useFinanceNativeHomeContext } from '../../facades/finance-native-summary/reads'
import { useFinancePageAdmission } from '../../facades/finance-page-read'
import { usePayrollAccess } from '../../facades/finance-payroll/api'
import { financeSettingsRoot } from '../../navigation/finance-settings-paths'
import type { IconName } from '../../components/primitives/icons'
import { nothingFolds, SidebarMenu, type SidebarMenuGroup, type SidebarMenuModel,
  type SidebarMenuRow } from '../../components/shared/sidebar-menu'

export const FinanceSidebarContent = () => {
  const { pathname } = useLocation()
  return <LiveFinanceMenu pathname={pathname} />
}

function row(to: string, label: string, icon: IconName, current: boolean): SidebarMenuRow {
  return { id: to, kind: 'row', label, to, leading: { icon }, selection: current ? 'current' : undefined }
}

function group(id: string, rows: SidebarMenuRow[], label?: string): SidebarMenuGroup {
  return { id, header: label ? { label, collapsible: false } : undefined, items: { status: 'ready', items: rows } }
}

function LiveFinanceMenu({ pathname }: { pathname: string }) {
  const { t } = useTranslation('finance')
  const { t: native } = useTranslation('financeNativeSummary')
  const { t: shell } = useTranslation('shell')
  const { t: pay } = useTranslation('financePayroll')
  const { t: time } = useTranslation('payrollTime')
  const admission = useFinancePageAdmission()
  const cash = useCashPage('preferences')
  const drafts = useFinanceDraftCapabilities()
  const ledger = useGeneralLedger()
  const payroll = usePayrollAccess()
  const context = useFinanceNativeHomeContext()
  const current = context.data && context.canUse() ? context.data : null
  const grant = (resourceType: 'finance_invoice' | 'finance_credit' | 'finance_settlement') =>
    current && hasNativeAction(current, { resourceType, action: 'view' })
  const hasCash = Boolean(cash.data && cash.canUse())
  const dest = (path: string, label: string, icon: IconName, selected?: boolean) =>
    row(path, label, icon, selected ?? (pathname === path || pathname.startsWith(path + '/')))
  const cashDest = (area: Parameters<typeof cashAreaLabel>[0], icon: IconName, label = cashAreaLabel(area, t)) =>
    dest(cashPagePath(area), label, icon)
  const root = [dest('/finance/live', t('title'), 'credits', pathname === '/finance' || pathname === '/finance/live')]
  if (admission.teamId) root.push(dest('/finance/live/me', native('myDesk'), 'person'))
  const groups = [group('home', root)]
  if (hasCash) groups.push(group('cash', [cashDest('receipts', 'fileText'), cashDest('transactions', 'rows'),
    cashDest('accounts', 'credits'), cashDest('suppliers', 'organisation', native('suppliersAndBills')),
    cashDest('reconciliation', 'fileSpreadsheet')], native('groups.cash')))
  const sales = []
  const invoices = grant('finance_invoice')
  if (invoices || (drafts.data && drafts.canUse())) sales.push(dest('/finance/live/invoices' + (invoices ? '' : '?tab=drafts'),
    native('invoices'), 'fileSpreadsheet', /^\/finance\/live\/(invoices|drafts)(\/|$)/.test(pathname)))
  if (grant('finance_credit')) sales.push(dest('/finance/live/credits', native('credits'), 'fileText'))
  if (grant('finance_settlement')) sales.push(dest('/finance/live/settlements', native('settlements'), 'credits'))
  if (admission.enabled) sales.push(dest('/finance/live/clients', shell('navigation.comms'), 'contacts'))
  if (sales.length) groups.push(group('sales', sales, native('groups.sales')))
  const people = []
  if (payroll.data && payroll.canUse()) {
    if (payroll.data.runsVisible) people.push(dest('/finance/live/payroll', pay('payroll'), 'credits',
      pathname === '/finance/live/payroll' || pathname.startsWith('/finance/live/payroll/runs')))
    const access = payroll.data
    if (access.peopleVisible) people.push(dest('/finance/live/payroll/people', pay('people'), 'contacts'))
    if (access.peopleVisible && access.runsVisible && (access.actions.includes('export')
      || (access.actions.includes('edit') && access.allowedCommands.includes('terms'))))
      people.push(dest('/finance/live/payroll/time', time('title'), 'calendarClock'))
  }
  if (people.length) groups.push(group('people', people, native('groups.people')))
  const books = []
  if (hasCash) books.push(dest('/finance/live/month-end', t('cashReports.monthEnd'), 'calendarClock'), cashDest('reports', 'barChart'))
  if (ledger.data && ledger.canUse()) books.push(dest(generalLedgerPath, t('ledger.title'), 'book'))
  if (books.length) groups.push(group('books', books, native('groups.books')))
  if (admission.enabled) groups.push(group('settings', [dest(financeSettingsRoot, t('bankSettings.settings'), 'settings')]))
  const model: SidebarMenuModel = { frame: 'aside', id: 'finance', label: t('title'), scrollKey: 'finance', groups }
  return <div className="contents" data-nessie-finance-navigation><SidebarMenu expansion={nothingFolds} model={model} /></div>
}
