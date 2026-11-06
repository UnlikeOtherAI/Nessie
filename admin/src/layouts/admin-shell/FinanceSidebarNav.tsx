import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { nothingFolds, SidebarMenu } from '../../components/shared/sidebar-menu'
import { FINANCE_MENU, financeMockPath } from '../../components/features/finance/mock-routes'

export const FinanceSidebarNav = () => {
  const { t } = useTranslation('finance')
  const { pathname } = useLocation()
  return <SidebarMenu expansion={nothingFolds} model={{ frame: 'aside', id: 'finance', label: t('title'), scrollKey: 'finance',
    groups: [{ id: 'finance-menu', header: { label: t('title'), collapsible: false }, items: { status: 'ready',
      items: [...FINANCE_MENU, 'review_map'].map(id => ({ id, kind: 'row', label: t(`menu.${id}`),
        to: financeMockPath(id), selection: pathname === financeMockPath(id) ? 'current' : undefined,
      })) } }] }} />
}
