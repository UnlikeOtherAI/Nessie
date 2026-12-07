import type { FinanceHelpModel } from '../../../../facades/finance-help/model'
import { GuideLink } from '../../../shared/GuideLink'
import { HelpRailSection, HelpRailTerms } from '../../../shared/HelpRail'

/** The shared rail's own passages, drawn from the page's help model. */
export const FinanceHelpContent = ({ model }: { model: FinanceHelpModel }) => <>
  <HelpRailSection title={model.title}>{model.summary}</HelpRailSection>
  {model.groups.map(group => <HelpRailSection key={group.id} title={group.title}>
    <HelpRailTerms terms={group.facts.map(fact => ({ term: fact.label, meaning: fact.value }))} />
  </HelpRailSection>)}
  <GuideLink href="https://nessie.works/docs/clients#team-finance" />
</>
