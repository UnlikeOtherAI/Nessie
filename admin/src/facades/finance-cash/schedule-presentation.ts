import { FinanceCashSchedulePreviewSchema, cashDate, previewCashSchedule, type FinanceCashPage, type FinanceCashRow } from '@nessie/schemas/finance-cash'
import type { FinanceFactGroup, FinanceOption, FinanceTableModel, FinanceWorkspaceModel } from '../../lib/interface/catalogue.generated'
import { formatNativeSummaryAmount } from '../finance-native-summary/presentation'
import { cashAreaLabel, cashPagePath, type CashText } from './presentation'
import { cashScheduleRecurrenceValues, type CashAction, type CashValues } from './form'

export const cashSchedulePath = (id?: string) => cashPagePath('schedules') + (id ? '/' + encodeURIComponent(id) : '')
const dateDisplay = (locale: string) => {
  const dates = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' })
  return (date: string) => dates.format(cashDate(date))
}
const money = (amount: string, currency: string, locale: string) =>
  formatNativeSummaryAmount(amount, locale) + ' ' + currency

export function scheduleActions(row: FinanceCashRow, write: boolean, t: CashText): FinanceOption[] {
  const { schedule, nextDate } = row
  if (!write || !schedule || !nextDate) return []
  const active: CashAction[] = nextDate <= schedule.today
    ? ['postScheduled', 'skipSchedule', 'editSchedule', 'pauseSchedule', 'stopSchedule']
    : ['editSchedule', 'pauseSchedule', 'skipSchedule', 'stopSchedule']
  const options: CashAction[] = schedule.state === 'paused' ? ['resumeSchedule', 'editSchedule', 'stopSchedule']
    : schedule.state === 'active' ? active : []
  return options.map(id => ({ id, label: t('cash.action.' + id) }))
}

function scheduleStatus(row: FinanceCashRow) {
  if (row.schedule?.state === 'active' && row.nextDate && row.nextDate <= row.schedule.today) return 'due'
  return row.schedule?.state ?? 'ended'
}

export function scheduleInventoryModel(page: FinanceCashPage, locale: string, t: CashText,
  filtered = false): FinanceWorkspaceModel {
  const title = cashAreaLabel('schedules', t)
  const date = dateDisplay(locale)
  return { title, actions: page.write ? [{ id: 'schedule', label: t('cash.action.schedule') }] : [],
    table: { title, emptyLabel: t(filtered ? 'cash.schedule.inventoryEmpty' : 'cash.schedule.firstEmpty'),
      columns: ['title', 'account', 'nextDate', 'status', 'amount']
        .map(id => ({ id, label: t('cash.' + id), numeric: id === 'amount' })),
      rows: page.rows.map(row => ({ id: row.id, openLabel: row.title, cells: [row.title, row.account ?? '',
        row.nextDate ? date(row.nextDate) : '', t('cash.schedule.' + scheduleStatus(row)),
        row.amount && row.currency ? money(row.amount, row.currency, locale) : ''] })) } }
}

export function scheduleDetailModel(page: FinanceCashPage, locale: string, t: CashText) {
  const row = page.rows[0]
  if (!row?.schedule || !page.scheduleHistory) return null
  const date = dateDisplay(locale)
  const history: FinanceTableModel = { title: t('cash.schedule.history'), emptyLabel: t('cash.schedule.historyEmpty'),
    columns: ['date', 'title', 'status', 'amount'].map(id => ({ id, label: t('cash.' + id), numeric: id === 'amount' })),
    rows: page.scheduleHistory.rows.map(item => ({ id: item.date, openLabel: item.entryId ? t('cash.schedule.transactions') : undefined,
      cells: [date(item.date), item.title,
      t('cash.' + (item.status === 'posted' ? 'posted' : 'schedule.skipped')), money(item.amount, item.currency, locale)] })) }
  const facts: FinanceFactGroup = { id: 'schedule', title: row.title, facts: [
    { label: t('cash.status'), value: t('cash.schedule.' + scheduleStatus(row)) },
    { label: t('cash.account'), value: row.account ?? '' },
    { label: t('cash.amount'), value: row.amount && row.currency ? money(row.amount, row.currency, locale) : '' },
    ...(row.transferAccount ? [{ label: t('cash.destination'), value: row.transferAccount }] : []),
    ...(row.receivedAmount && row.destinationCurrency ? [
      { label: t('cash.receivedAmount'), value: money(row.receivedAmount, row.destinationCurrency, locale) },
    ] : []),
    ...(row.feeAmount && row.currency ? [{ label: t('cash.feeAmount'), value: money(row.feeAmount, row.currency, locale) }] : []),
    { label: t('cash.schedule.timeZone'), value: row.schedule.timeZone },
    ...(row.schedule.nextDates.length ? [{ label: t('cash.schedule.occurrences'), value: row.schedule.nextDates.map(date).join(' · ') }] : []),
    ...(row.schedule.endsOn ? [{ label: t('cash.endsOn'), value: date(row.schedule.endsOn) }] : []),
    // A cancelled or finished schedule has no occurrences left to run.
    ...(row.schedule.remaining !== null && row.nextDate ? [{ label: t('cash.schedule.remaining'), value: new Intl.NumberFormat(locale).format(row.schedule.remaining) }] : []),
  ] }
  return { row, history, facts, actions: scheduleActions(row, page.write, t),
    transactionPaths: Object.fromEntries(page.scheduleHistory.rows.flatMap(item => item.entryId
      ? [[item.date, cashPagePath('transactions') + '/' + encodeURIComponent(item.entryId)]] : [])) }
}

export function scheduleFormValues(action: CashAction, selection?: FinanceCashRow): CashValues {
  const details = selection?.schedule
  if (action === 'schedule') return { scheduleKind: 'entry', shortMonth: 'lastDay', timeZone: 'UTC', endRule: 'never' }
  if (!selection || !details) return {}
  if (action === 'editSchedule') return {
    date: selection.nextDate ?? '', description: selection.title, amount: selection.amount ?? '',
    unit: selection.unit ?? 'month', interval: String(selection.interval ?? 1),
    count: details.remaining ? String(details.remaining) : '', endsOn: details.endsOn ?? '',
    endRule: details.endsOn ? 'date' : details.remaining ? 'count' : 'never',
    receivedAmount: selection.receivedAmount ?? '', feeAmount: selection.feeAmount ?? '',
    account: selection.accountId ?? '', timeZone: details.timeZone, shortMonth: details.shortMonth,
  }
  if (action === 'postScheduled') return { description: selection.title, amount: selection.amount ?? '',
    receivedAmount: selection.receivedAmount ?? '', feeAmount: selection.feeAmount ?? '' }
  return { missed: 'review' }
}

export function scheduleFormPreview(action: CashAction, values: CashValues, locale: string, t: CashText,
  selection?: FinanceCashRow): FinanceFactGroup | undefined {
  if (action !== 'schedule' && action !== 'editSchedule') return
  const result = FinanceCashSchedulePreviewSchema.safeParse({
    date: values.date, ...cashScheduleRecurrenceValues(values),
  })
  if (!result.success) return
  const { date, count, endsOn, unit, interval, shortMonth = 'lastDay', timeZone = 'UTC' } = result.data
  if ((endsOn && endsOn < date) || (endsOn && count)) return
  const existing = selection?.schedule
  const sameCadence = existing && date === selection?.nextDate && unit === selection.unit
  const rule = { startsOn: cashDate(sameCadence ? existing.startsOn : date), unit, interval, shortMonth,
    endsOn: endsOn ? cashDate(endsOn) : null }
  const dates = previewCashSchedule(rule, cashDate(date), count).map(dateDisplay(locale))
  if (!dates.length) return
  return { id: 'preview', title: t('cash.schedule.occurrences'),
    facts: [{ label: timeZone, value: dates.join(' · ') }] }
}

const actionHelp: Partial<Record<CashAction, string>> = { schedule: 'manualHelp', editSchedule: 'editHelp',
  postScheduled: 'postHelp', stopSchedule: 'cancelHelp', skipSchedule: 'skipHelp', pauseSchedule: 'pauseHelp',
  resumeSchedule: 'resumeHelp' }
export function scheduleFormContext(action: CashAction, locale: string, t: CashText, selection?: FinanceCashRow) {
  const key = actionHelp[action]
  if (!key) return undefined
  const caption = selection ? [selection.title, selection.nextDate ? dateDisplay(locale)(selection.nextDate) : '',
    selection.currency].filter(Boolean).join(' · ') : undefined
  return { caption, help: t('cash.schedule.' + key) }
}
