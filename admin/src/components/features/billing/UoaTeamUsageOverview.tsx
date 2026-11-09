import { useTranslation } from 'react-i18next'
import { useUoaTeamUsage } from '../../../facades/billing/team-usage'
import { QueryState } from '../../shared/QueryState'
import { BillingReadSection } from './BillingReadSection'

/** UOA-authored team attribution, never a share of organisation money. */
export const UoaTeamUsageOverview = () => {
  const { t, i18n } = useTranslation('billing')
  const overview = useUoaTeamUsage()
  const data = overview.data
  const status = { retry: () => { void overview.refetch() }, refreshing: overview.isFetching }
  const time = (value: string) => new Intl.DateTimeFormat(i18n.resolvedLanguage ?? i18n.language,
    { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
  return <QueryState query={overview} errorLabel={t('teamUsage.unavailable')} loadingLabel={t('credits.loading')}>
    {() => data && <div className="grid min-w-0 gap-8" data-testid="team-usage-overview">
      <div className="grid gap-2">
        <h2 className="admin-section-heading">{data.team.name} · {data.period.month}</h2>
        <p className="text-sm text-[color:var(--tx2)]">{data.description}</p>
      </div>
      <BillingReadSection title={t('teamUsage.activity')} section={data.sections.activity} {...status}>
        {(activity) => <section className="grid gap-2">
          <h2 className="admin-section-heading">{activity.recorded_calls.label}</h2>
          <p className="text-2xl font-semibold">{activity.recorded_calls.display}</p>
          <p className="text-sm text-[color:var(--tx2)]">{data.sections.activity.message}</p>
          <p className="text-sm text-[color:var(--tx2)]">{t('overview.asOf', { time: time(activity.as_of) })}</p>
        </section>}
      </BillingReadSection>
      <BillingReadSection title={t('teamUsage.recorded')} section={data.sections.recorded_credit_usage} {...status}>
        {(usage) => <section className="grid gap-3" data-testid="team-recorded-usage">
          <h2 className="admin-section-heading">{t('teamUsage.recorded')}</h2>
          <p className="text-sm text-[color:var(--tx2)]">{data.sections.recorded_credit_usage.message}</p>
          {usage.sources.length === 0 ? <p>{t('teamUsage.empty')}</p> : <ul className="grid gap-3">
            {usage.sources.map((source) => <li className="grid gap-1" key={source.source_ref}>
              <div className="flex flex-wrap justify-between gap-2">
                <span>{source.label}</span><span>{source.recorded_usage.display}</span>
              </div>
              {source.waived_usage.credits !== '0' && <p className="text-sm text-[color:var(--tx2)]">
                {t('teamUsage.waived')}: {source.waived_usage.display}
              </p>}
            </li>)}
          </ul>}
          <p className="text-sm text-[color:var(--tx2)]">{t('overview.asOf', { time: time(usage.as_of) })}</p>
        </section>}
      </BillingReadSection>
      <BillingReadSection title={t('teamUsage.retained')} section={data.sections.retained_credits} {...status}>
        {(history) => <section className="grid gap-3" data-testid="team-retained-history">
          <h2 className="admin-section-heading">{t('teamUsage.retained')}</h2>
          <p className="text-sm text-[color:var(--tx2)]">{data.sections.retained_credits.message}</p>
          {history.records.length === 0 ? <p>{t('teamUsage.empty')}</p> : <ul className="grid gap-3">
            {history.records.map((record) => <li className="grid gap-1" key={record.record_id}>
              <div className="flex flex-wrap justify-between gap-2">
                <span>{record.label}</span><span>{record.recorded_balance.display}</span>
              </div>
              <p className="text-sm text-[color:var(--tx2)]">{time(record.recorded_at)}</p>
            </li>)}
          </ul>}
        </section>}
      </BillingReadSection>
    </div>}
  </QueryState>
}
