import type { FinanceFactGroup } from '../../../../lib/interface/catalogue.generated'

export const CashFacts = ({ model }: { model: FinanceFactGroup }) => (
  <dl aria-label={model.title} className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3">
    {model.facts.map(fact => <div key={fact.label} className="min-w-0">
      <dt className="text-sm text-[color:var(--tx2)]">{fact.label}</dt>
      <dd className="break-words tabular-nums"><bdi>{fact.value}</bdi></dd>
    </div>)}
  </dl>
)
