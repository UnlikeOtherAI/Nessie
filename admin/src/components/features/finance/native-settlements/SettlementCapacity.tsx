import { useTranslation } from 'react-i18next'
import type { SettlementSourceRead } from '../../../../facades/finance-native-settlements/contracts'
import { Section } from '../../../shared/PageBody'

export const SettlementCapacity = ({ data, historical = false }: {
  data: SettlementSourceRead; historical?: boolean
}) => {
  const { t } = useTranslation('financeNativeSettlements')
  const cash = data.capacity.source.kind === 'settlement'
  return <Section title={t(historical ? 'historicalCapacity' : 'currentCapacity')}>
    <p>{t(cash ? 'cashMeaning' : 'creditMeaning')}</p>
    <dl className="grid min-w-0 gap-3 sm:grid-cols-2" data-nessie-private>
      {(['original', 'activeAllocated', 'recordedRefunds', 'available'] as const).map(key => <div key={key}>
        <dt className="text-sm text-[color:var(--tx2)]">{t('capacity.' + key)}</dt>
        <dd>{data.capacity[key].amount} {data.capacity[key].currency}</dd>
      </div>)}
    </dl>
    <p>{t('knownBy')}: {data.coverage.point.knownThrough}</p>
    <p>{t('effectiveBy')}: {data.coverage.point.effectiveThrough}</p>
    <p className="text-sm text-[color:var(--tx2)]">{t('coverage')}</p>
  </Section>
}
