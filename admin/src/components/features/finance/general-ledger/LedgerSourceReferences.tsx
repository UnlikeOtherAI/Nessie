import type { FinanceFactGroup } from '../../../../lib/interface/catalogue.generated'

export function LedgerSourceReferences({ group }: { group: FinanceFactGroup }) {
  return <ul aria-label={group.title}>
    {group.facts.map(ref => <li key={JSON.stringify([ref.label, ref.value])} className="break-all">
      {ref.label} · {ref.value}
    </li>)}
  </ul>
}
