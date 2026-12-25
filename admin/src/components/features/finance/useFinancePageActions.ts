import { useTranslation } from 'react-i18next'
import { useMobileLayout } from '../../../navigation/mobile-shell'
import type { PageHeaderAction, PageHeaderButtonAction } from '../../shared/ResponsivePageHeader'

/** Group occasional commands so they cannot crowd the page title off a phone. */
export function useFinancePageActions(items: PageHeaderButtonAction[]): PageHeaderAction[] {
  const mobile = useMobileLayout()
  const { t } = useTranslation('common')
  if (!mobile || !items.length) return items
  return [{
    id: 'finance-page-actions', kind: 'menu', icon: 'ellipsis', compact: true, priority: 1,
    label: t('header.moreActions'), items,
  }]
}
