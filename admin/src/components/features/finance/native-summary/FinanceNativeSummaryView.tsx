import { useTranslation } from 'react-i18next'
import type { NativeSummary } from '../../../../facades/finance-native-summary/load'
import { nativeScheduleComplete, type NativeCurrencyBalance } from '../../../../facades/finance-native-summary/model'
import { DataTable } from '../../../shared/DataTable'
import { Section } from '../../../shared/PageBody'

/** Decimal strings reach the screen intact, including values above Number.MAX_SAFE_INTEGER. */
export const formatNativeSummaryAmount = (value: string, locale: string): string => {
  const [whole = '', fraction] = value.split('.')
  const integer = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(BigInt(whole))
  if (fraction === undefined) return integer
  const decimal = new Intl.NumberFormat(locale).formatToParts(1.1).find(part => part.type === 'decimal')?.value ?? '.'
  const digit = new Intl.NumberFormat(locale, { useGrouping: false, maximumFractionDigits: 0 })
  return integer + decimal + [...fraction].map(value => digit.format(Number(value))).join('')
}
export const FinanceNativeSummaryView = ({ summary }: { summary: NativeSummary }) => {
  const { t, i18n } = useTranslation('financeNativeSummary')
  const amount = (value: string) => <bdi>{formatNativeSummaryAmount(value, i18n.language)}</bdi>
  const schedule = summary.schedule.state === 'read' ? summary.schedule.output : null
  const completeSchedule = schedule && nativeScheduleComplete(schedule)
  const date = (value: string) => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeZone: 'UTC' })
    .format(new Date(value + 'T00:00:00.000Z'))
  const disputesComplete = schedule?.sources.every(source => source.components.dispute.state === 'complete')
  return <div className="grid min-w-0 gap-6" data-native-summary-result>
    <Section title={t('recordedTitle')} description={t('coverage')}>
      {summary.invoiceIds.length === 0 ? <p role="status">{t('empty')}</p> : <DataTable<NativeCurrencyBalance>
        expandable label={t('recordedTitle')} rowKey={row => row.currency} rows={summary.balances} columns={[
          { key: 'currency', header: t('currency'), render: row => row.currency },
          { key: 'outstanding', header: t('outstanding'), align: 'right', render: row => amount(row.outstanding) },
          { key: 'activePayments', header: t('payments'), align: 'right', render: row => amount(row.activePayments) },
          { key: 'activeCredits', header: t('creditsApplied'), align: 'right', render: row => amount(row.activeCredits) },
        ]} />}
      <p className="text-sm text-[color:var(--tx3)]">{t('asOf', { date: new Intl.DateTimeFormat(i18n.language,
        { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(new Date(summary.point.knownThrough)) })}</p>
    </Section>
    <Section title={t('scheduleTitle')} description={t('scheduleBasis')}>
      {schedule && !disputesComplete ? <p role="status">{t('disputesMissing')}</p> : null}
      {schedule && completeSchedule && schedule.reconciliation.state === 'exact' ? schedule.reconciliation.currencies.length
        ? schedule.reconciliation.currencies.map(total => <Section key={total.currency} title={total.currency}>
          <dl className="grid gap-3">
            {(['overdue', 'disputed', 'unplaced', 'datedOutside'] as const).map(key => <div key={key}
              className="flex flex-wrap justify-between gap-3"><dt>{t(key)}</dt><dd>{amount(total[key].amount)}</dd></div>)}
            {schedule.buckets.map((bucket, index) => <div key={bucket.id}
              className="flex flex-wrap justify-between gap-3"><dt>{t('bucket', { start: date(bucket.start), end: date(bucket.end) })}</dt>
              <dd>{amount(total.buckets[index]!.amount.amount)}</dd></div>)}
          </dl>
        </Section>) : <p>{t('scheduleEmpty')}</p> : <p role="status">{t('scheduleUnavailable')}</p>}
    </Section>
  </div>
}
