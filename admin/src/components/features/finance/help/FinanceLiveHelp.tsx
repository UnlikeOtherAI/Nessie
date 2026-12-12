import { useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { FINANCE_HELP_NAMESPACES } from '../../../../facades/finance-help/content'
import { financeHelpModel, type FinanceHelpText } from '../../../../facades/finance-help/model'
import { financeHelpPage } from '../../../../facades/finance-help/pages'
import { FinanceHelpLayout } from '../FinanceHelpLayout'
import { FinanceHelpContent } from './FinanceHelpContent'
import { useFinancePageGuide } from './useFinancePageGuide'

/**
 * Help for every live Finance page, chosen from its address: the rail a person
 * reads and the one page function the assistant may call.
 */
export const FinanceLiveHelp = ({ children }: { children: ReactNode }) => {
  const { pathname, search } = useLocation()
  const { t } = useTranslation(FINANCE_HELP_NAMESPACES)
  // The help's keys are catalogue data (`namespace:path`), resolved here once.
  const text = t as unknown as FinanceHelpText
  const page = financeHelpPage(pathname, search)
  const guideRoot = useRef<HTMLDivElement>(null)
  useFinancePageGuide(guideRoot, page, text)
  return <FinanceHelpLayout screenId={'live-' + page} help={<FinanceHelpContent model={financeHelpModel(page, text)} />}>
    {children}
    {/* The assistant's function belongs to this empty element, never to the private page around it. */}
    <div ref={guideRoot} data-nessie-finance-help />
  </FinanceHelpLayout>
}
