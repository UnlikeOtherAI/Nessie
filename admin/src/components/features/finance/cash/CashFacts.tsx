import type { FinanceFactGroup } from '../../../../lib/interface/catalogue.generated'
import { FinanceKeyValueList } from '../FinanceProposalSection'

export const CashFacts = ({ model }: { model: FinanceFactGroup }) => (
  <FinanceKeyValueList
    ariaLabel={model.title}
    variant="cards"
    items={model.facts.map(fact => ({ label: fact.label, value: fact.value, bdi: true }))}
  />
)
