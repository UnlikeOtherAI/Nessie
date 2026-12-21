import { useTranslation } from 'react-i18next'
import { useFinanceTermsStatus } from '../../facades/finance-terms/api'
import { useNavigationLayout } from '../../navigation/mobile-shell'
import { FinanceSidebarContent } from './FinanceSidebarContent'

// This module is already lazy in AdminShellNavigation. On wide layouts the
// adjacent page owns the terms check. Observe that result without issuing
// another request or starting the menu's private reads under a closed gate.
// On phones the list itself can be the only mounted route to the detail.
export const FinanceSidebarNav = () => {
  const { i18n } = useTranslation('finance')
  const layout = useNavigationLayout()
  const terms = useFinanceTermsStatus(false, i18n.resolvedLanguage || i18n.language || 'en-GB')
  if (layout === 'split' && (!terms.data?.accepted || terms.isError)) return null
  return <FinanceSidebarContent />
}
