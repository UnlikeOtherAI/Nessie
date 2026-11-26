import { useTranslation } from 'react-i18next'
import type { SettlementSourceRead } from '../../../../facades/finance-native-settlements/contracts'
import { settlementCapacityPresentation } from '../../../../facades/finance-native-settlements/presentation'
import { Section } from '../../../shared/PageBody'

export const SettlementCapacity = ({ data, historical = false }: {
  data: SettlementSourceRead; historical?: boolean
}) => {
  const { t, i18n } = useTranslation('financeNativeSettlements')
  const model = settlementCapacityPresentation(data, historical, i18n.language, t)
  return <Section title={model.title}>
    <p>{model.meaning}</p>
    <dl className="grid min-w-0 gap-3 sm:grid-cols-2" data-nessie-private>
      {model.facts.map(fact => <div key={fact.label}>
        <dt className="text-sm text-[color:var(--tx2)]">{fact.label}</dt>
        <dd>{fact.value}</dd>
      </div>)}
    </dl>
    <p>{model.known.label}: {model.known.value}</p>
    <p>{model.effective.label}: {model.effective.value}</p>
    <p className="text-sm text-[color:var(--tx2)]">{model.coverage}</p>
  </Section>
}
