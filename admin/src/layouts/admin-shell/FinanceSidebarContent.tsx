import { cashAreas, cashAreaLabel, cashPagePath } from '../../facades/finance-cash/presentation'
import { FINANCE_MENU_ICONS } from '../../components/features/finance/finance-navigation'
import { useCashPage } from '../../facades/finance-cash/api'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useFinanceNativeHomeContext, hasNativeAction } from '../../facades/finance-native-summary/reads'
import { useFinanceDraftCapabilities } from '../../facades/finance-drafts/reads'
import { nothingFolds, SidebarMenu } from '../../components/shared/sidebar-menu'
import { FinanceMenu } from '../../components/features/finance/FinanceMenu'
import { useFinanceMock } from '../../components/features/finance/mock-store'

export const FinanceSidebarContent = ({ preview = false }: { preview?: boolean }) => {
  const { pathname } = useLocation()
  const snapshot = useFinanceMock()
  if (!preview && (pathname === '/finance' || pathname === '/finance/live' || pathname.startsWith('/finance/live/')))
    return <LiveFinanceMenu pathname={pathname} />
  return <FinanceMenu screen={pathname.split('/')[2] ?? snapshot.menuScreen} menuScreen={snapshot.menuScreen} />
}

const LiveFinanceMenu = ({ pathname }: { pathname: string }) => {
  const { t } = useTranslation('finance')
  const { t: native } = useTranslation('financeNativeSummary')
  const cash = useCashPage('preferences')
  const drafts = useFinanceDraftCapabilities()
  const nativeContext = useFinanceNativeHomeContext()
  const actions = nativeContext.data && nativeContext.canUse() ? nativeContext.data : null
  return <div className="contents" data-nessie-finance-navigation>
    <SidebarMenu expansion={nothingFolds} model={{ frame: 'aside', id: 'finance', label: t('title'), scrollKey: 'finance',
    groups: [{ id: 'live-finance', items: { status: 'ready', items: [
      { id: 'finance-home', kind: 'row', label: t('title'), to: '/finance/live', leading: { icon: 'credits' },
        selection: pathname === '/finance' || pathname === '/finance/live' ? 'current' : undefined },
      ...(cash.data && cash.canUse() ? cashAreas.map(area => ({ id: 'finance-cash-' + area, kind: 'row' as const,
        label: cashAreaLabel(area, t), to: cashPagePath(area), leading: { icon: cashIcons[area] },
        selection: pathname === cashPagePath(area) || pathname.startsWith(cashPagePath(area) + '/') ? 'current' as const : undefined })) : []),
      { id: 'finance-live-clients', kind: 'row', label: t('live.chooseClient'), to: '/finance/live/clients',
        leading: { icon: 'contacts' }, selection: pathname.startsWith('/finance/live/clients') ? 'current' : undefined },
      ...(drafts.data && drafts.canUse() ? [{ id: 'finance-live-drafts', kind: 'row' as const,
        label: t('drafts.title'), to: '/finance/live/drafts', leading: { icon: 'fileText' as const },
        selection: pathname.startsWith('/finance/live/drafts') ? 'current' as const : undefined }] : []),
      ...(actions ? ([
        { id: 'issuer', allowed: hasNativeAction(actions, { resourceType: 'finance_issuer', action: 'view' })
          || hasNativeAction(actions, { resourceType: 'finance_issuer', action: 'admin' }), icon: 'settings' as const },
        { id: 'invoices', allowed: hasNativeAction(actions, { resourceType: 'finance_invoice', action: 'view' }), icon: 'fileSpreadsheet' as const },
        { id: 'credits', allowed: hasNativeAction(actions, { resourceType: 'finance_credit', action: 'view' }), icon: 'fileText' as const },
        { id: 'settlements', allowed: hasNativeAction(actions, { resourceType: 'finance_settlement', action: 'view' }), icon: 'credits' as const },
      ]).filter(item => item.allowed).map(item => ({ id: 'finance-native-' + item.id, kind: 'row' as const,
        label: native(item.id), to: '/finance/live/' + item.id, leading: { icon: item.icon },
        selection: pathname === '/finance/live/' + item.id || pathname.startsWith('/finance/live/' + item.id + '/')
          ? 'current' as const : undefined })) : []),
      { id: 'finance-demo', kind: 'row', label: t('live.viewDemo'), to: '/finance/overview',
        leading: { icon: 'layers' } },
    ] } }] }} />
  </div>
}

const cashIcons = { ...FINANCE_MENU_ICONS, reconciliation: 'fileSpreadsheet', templates: 'layers' } as const
