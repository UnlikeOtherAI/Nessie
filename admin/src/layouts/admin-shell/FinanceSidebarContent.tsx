import { useLayoutEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useCashPage } from '../../facades/finance-cash/api'
import { cashAreaLabel, cashPagePath } from '../../facades/finance-cash/presentation'
import { useFinanceClientCapabilities, useFinanceClientSettings } from '../../facades/finance-clients/hooks'
import { useFinanceDraftCapabilities } from '../../facades/finance-drafts/reads'
import { generalLedgerPath, useGeneralLedger } from '../../facades/finance-general-ledger'
import { hasNativeAction, useFinanceNativeHomeContext } from '../../facades/finance-native-summary/reads'
import { useFinancePageAdmission } from '../../facades/finance-page-read'
import { usePayrollAccess } from '../../facades/finance-payroll/api'
import { useFinancePayrollSetup, useFinanceTeamAccess } from '../../facades/finance-settings-access'
import { financeSettingsPath } from '../../navigation/finance-settings-paths'
import { useOptionalAuthSession } from '../../providers/AuthSessionProvider'
import { FinanceMenu } from '../../components/features/finance/FinanceMenu'
import { useFinanceMock } from '../../components/features/finance/mock-store'
import type { IconName } from '../../components/primitives/icons'
import { nothingFolds, SidebarMenu, type SidebarMenuGroup, type SidebarMenuModel,
  type SidebarMenuRow } from '../../components/shared/sidebar-menu'

type LastMenu = { identity: string; model: SidebarMenuModel }

function PreviewMenu({ pathname }: { pathname: string }) {
  const snapshot = useFinanceMock()
  return <FinanceMenu screen={pathname.split('/')[2] ?? snapshot.menuScreen} menuScreen={snapshot.menuScreen} />
}

export const FinanceSidebarContent = ({ preview = false }: { preview?: boolean }) => {
  const { pathname } = useLocation()
  const { t } = useTranslation('finance')
  const { identity } = useFinancePageAdmission()
  const last = useRef<LastMenu | null>(null)
  if (preview) return <PreviewMenu pathname={pathname} />
  if (pathname === '/finance' || pathname === '/finance/live' || pathname.startsWith('/finance/live/'))
    return <LiveFinanceMenu pathname={pathname} remember={model => { last.current = { identity, model } }} />
  // An example must never start a private read. Keep only the navigation labels from the same viewer and team.
  const model = last.current?.identity === identity ? last.current.model : {
    frame: 'aside' as const, id: 'finance' as const, label: t('title'), groups: [
      group('home', [row('/finance/live', t('title'), 'credits', false)]),
    ],
  }
  return <div inert className="opacity-50"><SidebarMenu expansion={nothingFolds} model={model} /></div>
}

function row(to: string, label: string, icon: IconName, current: boolean): SidebarMenuRow {
  return { id: to, kind: 'row', label, to, leading: { icon }, selection: current ? 'current' : undefined }
}

function group(id: string, rows: SidebarMenuRow[], label?: string): SidebarMenuGroup {
  return { id, header: label ? { label, collapsible: false } : undefined, items: { status: 'ready', items: rows } }
}

function LiveFinanceMenu({ pathname, remember }: { pathname: string; remember: (model: SidebarMenuModel) => void }) {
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
  const clients = useFinanceClientCapabilities()
  const auth = useOptionalAuthSession()
  const current = context.data && context.canUse() ? context.data : null
  const grant = (resourceType: 'finance_invoice' | 'finance_credit' | 'finance_settlement') =>
    current && hasNativeAction(current, { resourceType, action: 'view' })
  const hasCash = Boolean(cash.data && cash.canUse())
  const hasLedger = Boolean(ledger.data && ledger.canUse())
  const hasIssuer = current && hasNativeAction(current, { resourceType: 'finance_issuer', action: 'admin' })
  const bookSettings = hasCash ? 'banks' : hasIssuer ? 'issuer' : hasLedger ? 'ledger' : null
  const employerSetup = useFinancePayrollSetup(!bookSettings)
  const canReadEmployerSetup = employerSetup.data && employerSetup.canUse()
  const teamAccess = useFinanceTeamAccess(!bookSettings && !canReadEmployerSetup)
  const canManageAccess = (teamAccess.canUse() && Boolean(teamAccess.data?.roles.length))
    || auth?.me?.user.superAdmin === true
  const settings = bookSettings ?? (canReadEmployerSetup ? 'employers' : canManageAccess ? 'access' : null)
  const source = clients.data?.state === 'ready' && clients.canUse() ? clients.data : null
  const canReadClients = source && source.binding.teamId === admission.teamId
    && source.binding.organizationId === admission.organizationId && source.roles.some(role => role.state === 'ready')
  const clientSettings = useFinanceClientSettings(!canReadClients && Boolean(clients.data || clients.isError))
  const canConfigureClients = clientSettings.canUse()
    && clientSettings.data?.teams.some(team => team.id === admission.teamId && team.canConfigure)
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
  if (canReadClients || canConfigureClients) sales.push(dest('/finance/live/clients', shell('navigation.comms'), 'contacts'))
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
  if (hasCash || (payroll.canUse() && payroll.data?.runsVisible && payroll.data.actions.includes('export')))
    books.push(dest('/finance/live/month-end', t('cashReports.monthEnd'), 'calendarClock'))
  if (hasCash) books.push(cashDest('reports', 'barChart'))
  if (hasLedger) books.push(dest(generalLedgerPath, t('ledger.title'), 'book'))
  if (books.length) groups.push(group('books', books, native('groups.books')))
  if (admission.enabled && settings) groups.push(group('settings', [
    dest(financeSettingsPath(settings), t('bankSettings.settings'), 'settings'),
  ]))
  const model: SidebarMenuModel = { frame: 'aside', id: 'finance', label: t('title'), scrollKey: 'finance', groups }
  useLayoutEffect(() => { remember(model) })
  return <div className="contents" data-nessie-finance-navigation><SidebarMenu expansion={nothingFolds} model={model} /></div>
}
