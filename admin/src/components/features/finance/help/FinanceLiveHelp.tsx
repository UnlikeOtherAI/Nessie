import { useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { FINANCE_HELP_NAMESPACES } from '../../../../facades/finance-help/content'
import { financeHelpModel, type FinanceHelpText } from '../../../../facades/finance-help/model'
import { financeHelpPage } from '../../../../facades/finance-help/pages'
import { GuideLink } from '../../../shared/GuideLink'
import { HelpRailSection, HelpRailTerms } from '../../../shared/HelpRail'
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
  const model = financeHelpModel(page, text)
  const help = <>
    <HelpRailSection title={model.title}>{model.summary}</HelpRailSection>
    {model.groups.map(group => <HelpRailSection key={group.id} title={group.title}>
      <HelpRailTerms terms={group.facts.map(fact => ({ term: fact.label, meaning: fact.value }))} />
    </HelpRailSection>)}
    <GuideLink href="https://nessie.works/docs/clients#team-finance" />
  </>
  return <FinanceHelpLayout screenId={'live-' + page} help={help}>
    {children}
    <div ref={guideRoot} data-nessie-finance-help />
  </FinanceHelpLayout>
}
