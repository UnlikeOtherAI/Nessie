import type { FinanceSummaryModel, FinanceTableColumn } from '../../lib/interface/catalogue.generated'
import type { NativeSummary } from './load'
import { nativeScheduleComplete, summaryAmount, type NativeCurrencyBalance } from './model'

/** Format the exact decimal, including a negative amount smaller than one currency unit. */
export const formatNativeSummaryAmount = (value: string, locale: string): string => {
  const [whole = '', fraction] = value.split('.')
  const integer = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(whole === '-0' ? -0 : BigInt(whole))
  if (fraction === undefined) return integer
  const decimal = new Intl.NumberFormat(locale).formatToParts(1.1).find(part => part.type === 'decimal')?.value ?? '.'
  const digit = new Intl.NumberFormat(locale, { useGrouping: false, maximumFractionDigits: 0 })
  return integer + decimal + [...fraction].map(value => digit.format(Number(value))).join('')
}

export const financeSummaryModel = (summary: NativeSummary, locale: string,
  t: (key: string, options?: Record<string, string>) => string): FinanceSummaryModel & { balanceNotice?: string } => {
  const amount = (value: string) => formatNativeSummaryAmount(value, locale)
  const dates = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' })
  const date = (value: string) => dates.format(new Date(value + 'T00:00:00.000Z'))
  // Schedule buckets are half-open: a due date equal to a bucket's end belongs to the next one.
  const dayBefore = (value: string) =>
    new Date(Date.parse(value + 'T00:00:00.000Z') - 86_400_000).toISOString().slice(0, 10)
  const schedule = summary.schedule.state === 'read' ? summary.schedule.output : null
  const totals = schedule && nativeScheduleComplete(schedule) && schedule.reconciliation.state === 'exact'
    ? schedule.reconciliation.currencies : undefined
  const net = summary.clientPosition?.state === 'complete' ? summary.clientPosition.amounts : undefined
  const columns: (FinanceTableColumn & { id: keyof NativeCurrencyBalance | 'net' })[] = [
    { id: 'currency', label: t('currency'), numeric: false },
    { id: 'outstanding', label: t(summary.filter ? 'invoiceBalance' : 'outstanding'), numeric: true },
    { id: 'activePayments', label: t('payments'), numeric: true },
    { id: 'activeCredits', label: t('creditsApplied'), numeric: true },
  ]
  if (net) columns.push({ id: 'net', label: t('netPosition'), numeric: true })
  const byCurrency = new Map(summary.balances.map(row => [row.currency, row]))
  const currencies = [...new Set([...byCurrency.keys(), ...Object.keys(net ?? {}) as Array<NativeCurrencyBalance['currency']>])]
    .sort((a, b) => a.localeCompare(b))
  const asOf = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })
  return {
    balances: { title: t('recordedTitle'), columns, emptyLabel: t('empty'),
      rows: currencies.map(currency => ({ id: currency, cells: columns.map(({ id }) => {
        if (id === 'currency') return currency
        const value = id === 'net' ? net?.[currency] : byCurrency.get(currency)?.[id]
        return amount(value ?? summaryAmount(0n, currency))
      }) })) },
    coverage: t('coverage'), asOf: t('asOf', { date: asOf.format(new Date(summary.point.knownThrough)) }),
    balanceNotice: summary.filter ? t(net ? 'netBasis' : 'netUnavailable') : undefined,
    scheduleTitle: t('scheduleTitle'), scheduleBasis: t('scheduleBasis'),
    disputeNotice: (summary.filter && !schedule) || schedule?.sources.some(source => source.components.dispute.state !== 'complete')
      ? t('disputesMissing') : undefined,
    scheduleNotice: totals ? totals.length ? undefined : t('scheduleEmpty') : t('scheduleUnavailable'),
    groups: totals && schedule ? totals.map(total => ({
      id: total.currency, title: total.currency,
      facts: [...(['overdue', 'disputed', 'unplaced', 'datedOutside'] as const).map(key =>
        ({ label: t(key), value: amount(total[key].amount) })),
      ...schedule.buckets.map((bucket, index) =>
        ({ label: t('bucket', { start: date(bucket.start), end: date(dayBefore(bucket.end)) }),
          value: amount(total.buckets[index]!.amount.amount) }))],
    })) : [],
  }
}
