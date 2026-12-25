import { useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { FINANCE_HELP_NAMESPACES } from '../../../../facades/finance-help/content'
import type { FinanceHelpText } from '../../../../facades/finance-help/model'
import { financePageHelp } from '../../../../facades/finance-help/page-help'
import { financeHelpPage } from '../../../../facades/finance-help/pages'
import type { HelpText } from '../../../../facades/page-help/model'
import { HelpPassages } from '../../../shared/PageHelpPassages'
import { FinanceHelpLayout } from '../FinanceHelpLayout'
import { useFinancePageGuide } from './useFinancePageGuide'

/**
 * Help for every live Finance page, chosen from its address: the rail a person
 * reads and the one page function the assistant may call.
 */
export const FinanceLiveHelp = ({ children }: { children: ReactNode }) => {
  const { pathname, search } = useLocation()
  const { t } = useTranslation(FINANCE_HELP_NAMESPACES)
  const text = t as unknown as FinanceHelpText
  const page = financeHelpPage(pathname, search)
  const guideRoot = useRef<HTMLDivElement>(null)
  useFinancePageGuide(guideRoot, page, text)
  return <FinanceHelpLayout screenId={'live-' + page} help={<HelpPassages help={financePageHelp(page, t as unknown as HelpText)} />}>
    {children}
    <div ref={guideRoot} data-nessie-finance-help />
  </FinanceHelpLayout>
}
