import { useTranslation } from 'react-i18next'
import type { NativeSummary } from '../../../../facades/finance-native-summary/load'
import { financeSummaryModel } from '../../../../facades/finance-native-summary/presentation'
import { Section } from '../../../shared/PageBody'
import { FinanceDataTable } from '../FinanceDataTable'

export const FinanceNativeSummaryView = ({ summary }: { summary: NativeSummary }) => {
  const { t, i18n } = useTranslation('financeNativeSummary')
  const model = financeSummaryModel(summary, i18n.language, t)
  return <div className="grid min-w-0 gap-6" data-native-summary-result>
    <Section title={model.balances.title} description={model.coverage}>
      <FinanceDataTable model={model.balances} />
      {model.balanceNotice ? <p className="text-sm text-[color:var(--tx3)]">{model.balanceNotice}</p> : null}
      <p className="text-sm text-[color:var(--tx3)]">{model.asOf}</p>
    </Section>
    <Section title={model.scheduleTitle} description={model.scheduleBasis}>
      {model.disputeNotice ? <p role="status">{model.disputeNotice}</p> : null}
      {model.scheduleNotice ? <p role="status">{model.scheduleNotice}</p> : null}
      {model.groups.map(group => <Section key={group.id} title={group.title}>
        <dl className="grid w-full max-w-xl divide-y divide-[color:var(--sep)]">{group.facts.map(fact => <div key={fact.label}
          className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-4 py-2">
          <dt>{fact.label}</dt><dd className="text-end tabular-nums"><bdi>{fact.value}</bdi></dd>
        </div>)}</dl>
      </Section>)}
    </Section>
  </div>
}
