import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { nothingFolds, SidebarMenu } from '../../components/shared/sidebar-menu'
import { FINANCE_MENU, financeMockPath } from '../../components/features/finance/mock-routes'
import navigation from '../../components/features/finance/data/navigation.json'
import { useFinanceMock } from '../../components/features/finance/mock-store'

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
    groups: [{ id: 'finance-menu', header: { label: t('title'), collapsible: false }, items: { status: 'ready',
      items: restricted ? [{ id: 'clients', kind: 'row', label: shell('navigation.comms'),
        to: financeMockPath('clients_finance_off') }]
        : [...FINANCE_MENU, 'review_map'].map(id => ({ id, kind: 'row', label: t(`menu.${id}`),
          to: financeMockPath(destinations[id] ?? id), selection: owner === id ? 'current' : undefined,
        })) } }] }} />
}
