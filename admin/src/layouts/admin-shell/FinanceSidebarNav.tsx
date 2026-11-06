import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { nothingFolds, SidebarMenu } from '../../components/shared/sidebar-menu'
import { FINANCE_MENU, financeMockPath } from '../../components/features/finance/mock-routes'
import navigation from '../../components/features/finance/data/navigation.json'

export const FinanceSidebarNav = () => {
  const { t } = useTranslation('finance')
  const { t: shell } = useTranslation('shell')
  const { pathname } = useLocation()
  const screen = pathname.split('/')[2] ?? 'overview'
  const owner = (navigation.owners as Record<string, string | null>)[screen]
  const restricted = navigation.restricted.includes(screen)
  return <SidebarMenu expansion={nothingFolds} model={{ frame: 'aside', id: 'finance', label: t('title'), scrollKey: 'finance',
    groups: [{ id: 'finance-menu', header: { label: t('title'), collapsible: false }, items: { status: 'ready',
      items: restricted ? [{ id: 'clients', kind: 'row', label: shell('navigation.comms'),
        to: financeMockPath('clients_finance_off') }]
        : [...FINANCE_MENU, 'review_map'].map(id => ({ id, kind: 'row', label: t(`menu.${id}`),
          to: financeMockPath(id), selection: pathname === financeMockPath(id) || owner === id ? 'current' : undefined,
        })) } }] }} />
}
