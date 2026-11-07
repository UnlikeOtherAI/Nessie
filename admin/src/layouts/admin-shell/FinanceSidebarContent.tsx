import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { nothingFolds, SidebarMenu } from '../../components/shared/sidebar-menu'
import { FINANCE_MENU, financeMockPath } from '../../components/features/finance/mock-routes'
import navigation from '../../components/features/finance/data/navigation.json'
import { useFinanceMock } from '../../components/features/finance/mock-store'
import type { IconName } from '../../components/primitives/icons'

const menuIcons: Record<(typeof FINANCE_MENU)[number] | 'review_map', IconName> = {
  overview: 'dashboard', receipts: 'fileText', transactions: 'rows', accounts: 'credits',
  invoices: 'fileSpreadsheet', suppliers: 'organisation', schedules: 'calendarClock',
  reports: 'barChart', preferences: 'settings', review_map: 'layers',
}

export const FinanceSidebarContent = () => {
  const { t } = useTranslation('finance')
  const { t: shell } = useTranslation('shell')
  const { pathname } = useLocation()
  const snapshot = useFinanceMock()
  const screen = pathname.split('/')[2] ?? snapshot.menuScreen
  const destinations = (navigation.destinations as Record<string, Record<string, string>>)[screen]
    ?? (navigation.destinations as Record<string, Record<string, string>>)[snapshot.menuScreen]!
  const owner = FINANCE_MENU.find(id => destinations[id] === screen)
    ?? (navigation.active as Record<string, string | null>)[screen]
  const restricted = navigation.restricted.includes(screen)
  return <SidebarMenu expansion={nothingFolds} model={{ frame: 'aside', id: 'finance', label: t('title'), scrollKey: 'finance',
    groups: [{ id: 'finance-menu', items: { status: 'ready',
      items: restricted ? [{ id: 'clients', kind: 'row', label: shell('navigation.comms'),
        leading: { icon: 'contacts' }, to: financeMockPath('clients_finance_off') }]
        : [...FINANCE_MENU, 'review_map' as const].map(id => ({ id, kind: 'row', label: t(`menu.${id}`),
          leading: { icon: menuIcons[id] },
          to: financeMockPath(destinations[id] ?? id), selection: owner === id ? 'current' : undefined,
        })) } }] }} />
}
