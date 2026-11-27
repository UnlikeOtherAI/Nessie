import { FinanceCurrencySchema } from '@nessie/schemas/finance-money'
import { FINANCE_YEAR_MONTH_LENGTHS, FinanceConversionRequestSchema, FinanceReportingRequestSchema,
  FinanceReportingTimezoneSchema, type FinanceConversion, type FinanceExchangeRate,
  type FinanceReportingCommand, type FinanceReportingPage } from '@nessie/schemas/finance-reporting'
import type { FinanceFormField, FinanceFormModel, FinanceTableModel } from '../../lib/interface/catalogue.generated'
import { formatNativeSummaryAmount } from '../finance-native-summary/presentation'

type Text = (key: string, values?: Record<string, string | number>) => string
type Values = Record<string, string>
export type ReportingForm = 'settings' | 'rate' | 'conversion'

const monthOptions = (locale: string) => {
  const monthName = new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' })
  return FINANCE_YEAR_MONTH_LENGTHS.map((_, month) => ({
    id: String(month + 1), label: monthName.format(new Date(Date.UTC(2026, month, 1))),
  }))
}
const currencyOptions = FinanceCurrencySchema.options.map(code => ({ id: code, label: code }))

export function reportingFormModel(kind: ReportingForm, values: Values, locale: string, t: Text): FinanceFormModel {
  const field = (id: string, control: FinanceFormField['control'], options: FinanceFormField['options'] = [],
    hint?: string, required = true): FinanceFormField => ({ id, control, options, hint, value: values[id] ?? '',
    label: t('reporting.' + id), required })
  const choice = (id: string, options: FinanceFormField['options'] = currencyOptions) => field(id, 'choice', options)
  const rateDateFields = [choice('from'), choice('to'), field('date', 'calendar')]
  let fields: FinanceFormField[]
  if (kind === 'settings') {
    const days = FINANCE_YEAR_MONTH_LENGTHS[Number(values.yearStartMonth) - 1] ?? 31
    fields = [field('currency', 'choice', [{ id: '', label: t('cash.none') }, ...currencyOptions], undefined, false),
      choice('timezone', FinanceReportingTimezoneSchema.options.map(zone => ({ id: zone, label: zone }))),
      choice('yearStartMonth', monthOptions(locale)),
      choice('yearStartDay', Array.from({ length: days }, (_, i) => ({ id: String(i + 1), label: String(i + 1) }))) ]
  } else if (kind === 'rate') {
    const help = t('reporting.rateHelp')
    const direction = values.from && values.to ? t('reporting.direction', { from: values.from, to: values.to }) + ' ' + help : help
    fields = [...rateDateFields, field('rate', 'decimal', [], direction), field('source', 'text')]
  } else {
    fields = [...rateDateFields, field('amount', 'decimal')]
  }
  return { title: t('reporting.' + kind), submitLabel: t('reporting.' + kind + 'Submit'), fields }
}

export const reportingSettingsValues = (page: FinanceReportingPage): Values => ({
  currency: page.settings.currency ?? '', timezone: page.settings.timezone,
  yearStartMonth: String(page.settings.yearStartMonth), yearStartDay: String(page.settings.yearStartDay),
})
export const reportingRateValues = (selection?: Pick<FinanceExchangeRate, 'from' | 'to' | 'date'>, record?: FinanceExchangeRate): Values =>
  ({ from: selection?.from ?? '', to: selection?.to ?? '', date: selection?.date ?? '',
    rate: record?.rate ?? '', source: record?.source ?? '' })

export function reportingCommand(values: Values, state: { kind: 'settings'; revision: number } |
  { kind: 'rate'; priorId: string | null }): FinanceReportingCommand {
  const command = state.kind === 'settings' ? { action: 'settings', expectedRevision: state.revision, settings: {
    currency: values.currency || null, timezone: values.timezone,
    yearStartMonth: Number(values.yearStartMonth), yearStartDay: Number(values.yearStartDay),
  } } : { action: 'rate', expectedRateId: state.priorId, from: values.from, to: values.to,
    date: values.date, rate: values.rate, source: values.source }
  return FinanceReportingRequestSchema.shape.command.parse(command)
}

export const reportingConversionInput = (values: Values) => FinanceConversionRequestSchema.parse({
  money: { currency: values.from, amount: values.amount?.trim() }, to: values.to, date: values.date,
})

export function reportingRateTable(page: FinanceReportingPage, locale: string, t: Text): FinanceTableModel {
  const format = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' })
  return { title: t('reporting.rates'), emptyLabel: t('reporting.empty'),
    columns: ['pair', 'date', 'rate', 'source', 'version', 'status'].map(id => ({
      id, label: t('reporting.' + id), numeric: id === 'rate',
    })),
    rows: page.rates.map(({ record, current }) => ({ id: record.id, cells: [
      record.from + ' → ' + record.to, format.format(new Date(record.date + 'T00:00:00Z')),
      formatNativeSummaryAmount(record.rate, locale), record.source,
      String(record.revision), t(current ? 'reporting.current' : 'reporting.superseded'),
    ] })),
  }
}

export function reportingConversionResult(result: FinanceConversion, locale: string, t: Text): string {
  if (result.status !== 'converted' && result.status !== 'same_currency') return t('reporting.' + result.status)
  const amount = formatNativeSummaryAmount(result.money.amount, locale) + ' ' + result.money.currency
  if (result.status === 'same_currency') return t('reporting.same_currency', { amount })
  return t('reporting.converted', { amount, version: result.rate.revision,
    rate: formatNativeSummaryAmount(result.rate.rate, locale), source: result.rate.source })
}
