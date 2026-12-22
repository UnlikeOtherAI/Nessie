import { useTranslation } from 'react-i18next'
import { useFinanceTermsStatus } from '../../facades/finance-terms/api'
import { supportsNativeFinanceStack } from '../../lib/native-shell'
import { useNavigationLayout } from '../../navigation/mobile-shell'
import { useNativeSplitStack } from '../../navigation/native-stack'
import { FinanceSidebarContent } from './FinanceSidebarContent'

// This module is already lazy in AdminShellNavigation. On wide layouts the
// adjacent page owns the terms check. Observe that result without issuing
// another request or starting the menu's private reads under a closed gate.
// On phones the list itself can be the only mounted route to the detail.
// Where the installed app draws that page, no web gate is mounted to make the
// check, so the menu makes it or the app's list column waits for rows forever.
export const FinanceSidebarNav = () => {
  const { i18n } = useTranslation('finance')
  const layout = useNavigationLayout()
  const splitStack = useNativeSplitStack()
  const pageIsNative = splitStack && supportsNativeFinanceStack()
  const terms = useFinanceTermsStatus(pageIsNative, i18n.resolvedLanguage || i18n.language || 'en-GB')
  if (layout === 'split' && (!terms.data?.accepted || terms.isError)) return null
  return <FinanceSidebarContent />
}
