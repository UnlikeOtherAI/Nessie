import { FinanceCurrencySchema } from '@nessie/schemas/finance-money'
import type { FinanceCashReport, FinanceReportPeriod } from '@nessie/schemas/finance-cash-reports'
import type { FinanceFactGroup, FinanceFormModel, FinanceTableModel } from '../../lib/interface/catalogue.generated'
import { cashRecordPath, type CashText } from '../finance-cash/presentation'
import { formatNativeSummaryAmount } from '../finance-native-summary/presentation'

const money = (amount: string, currency: string, locale: string) => formatNativeSummaryAmount(amount, locale) + ' ' + currency
const day = (value: string, locale: string) => new Intl.DateTimeFormat(locale,
  { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(value + 'T00:00:00Z'))

export function cashBalancesModel(balances: FinanceCashReport['balances'], through: string, locale: string,
  t: CashText): FinanceFactGroup & { asOf: string } {
  return { id: 'cash', title: t('cashReports.cashBalances'), facts: balances.map(row => ({
    label: row.currency, value: money(row.amount, row.currency, locale),
  })), asOf: day(through, locale) }
}

export const cashReportCurrencyOptions = FinanceCurrencySchema.options.map(id => ({ id, label: id }))
export function cashReportFormModel(period: Omit<FinanceReportPeriod, 'currency'> & { currency: string },
  t: CashText): FinanceFormModel {
  return { title: t('cashReports.period'), submitLabel: t('cashReports.apply'), fields: [
    { id: 'since', label: t('cash.from'), control: 'calendar', value: period.since, required: true, options: [] },
    { id: 'until', label: t('cash.to'), control: 'calendar', value: period.until, required: true, options: [] },
    { id: 'currency', label: t('cashReports.reportingCurrency'), control: 'choice', value: period.currency, required: false,
      options: [{ id: '', label: t('cashReports.originalCurrencies') }, ...cashReportCurrencyOptions] },
  ] }
}
export const reportFlows = ['receipts', 'payments', 'transfers'] as const

export function cashReportModel(report: FinanceCashReport, locale: string, t: CashText) {
  const totalsColumns = ['cash.currency', 'cashReports.receipts', 'cashReports.payments', 'cash.net']
    .map((key, index) => ({ id: key, label: t(key), numeric: index > 0 }))
  const totalsRows = (rows: FinanceCashReport['totals']) => rows.map(row => ({ id: row.currency, cells: [
    row.currency, money(row.incoming, row.currency, locale), money(row.outgoing, row.currency, locale),
    money(row.net, row.currency, locale),
  ] }))
  const total: FinanceTableModel = { title: t('cashReports.originalCurrencies'), columns: totalsColumns,
    rows: totalsRows(report.totals), emptyLabel: t('cashReports.noActivity') }
  const converted: FinanceTableModel | undefined = report.reporting ? {
    title: t('cashReports.reportingCurrency'), columns: totalsColumns, rows: totalsRows([report.reporting]),
    emptyLabel: t('cashReports.noActivity'),
  } : undefined
  const sources: FinanceTableModel = {
    title: t('cashReports.sourceEntries'), emptyLabel: t('cashReports.noActivity'),
    columns: ['cash.date', 'cash.description', 'cash.account', 'cash.amount', 'cashReports.flow',
      ...(report.reporting ? ['cashReports.reportingCurrency'] : [])]
      .map((key, index) => ({ id: key, label: t(key), numeric: index === 3 || index === 5 })),
    rows: report.sources.map(row => ({
      id: cashRecordPath('transactions', row.id), openLabel: row.description,
      cells: [day(row.date, locale), row.description, row.account, money(row.amount, row.currency, locale),
        t('cashReports.' + row.flow) + (row.reversesId ? ' · ' + t('cash.kind.reversal') : ''),
        ...(report.reporting ? [row.exclusion ? t('cashReports.' + row.exclusion) : row.reportAmount === null ? '—'
          : money(row.reportAmount, report.reporting.currency, locale)
            + (row.rate ? ' · ' + formatNativeSummaryAmount(row.rate.rate, locale) + ' · ' + row.rate.source : '')] : []),
      ],
    })),
  }
  const exports = report.exports.map(row => ({ id: row.id, label: new Intl.DateTimeFormat(locale,
    { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(row.savedAt)) }))
  return { total, converted, sources, exports }
}
