import type { FinanceCashCommand, FinanceCashRow } from '@nessie/schemas/finance-cash'
import { FinanceCurrencySchema } from '@nessie/schemas/finance-money'
import type { FinanceFormControl, FinanceFormField, FinanceFormModel, FinanceOption } from '../../lib/interface/catalogue.generated'
import type { CashText } from './presentation'

export type CashAction = FinanceCashCommand['action']
export type CashValues = Record<string, string>
export const cashScheduleRecurrenceValues = (values: CashValues) => ({
  unit: values.unit, interval: Number(values.interval),
  endsOn: values.endRule === 'date' ? values.endsOn : null,
  count: values.endRule === 'count' ? Number(values.count) : null,
  timeZone: values.timeZone, shortMonth: values.shortMonth,
})
const actionFields: Record<CashAction, string[]> = {
  account: ['name', 'currency', 'date', 'opening'], entry: ['account', 'date', 'description', 'amount', 'supplier', 'receipt'],
  transfer: ['account', 'destination', 'date', 'description', 'amount'], supplier: ['name', 'reference'],
  receipt: ['description', 'supplier', 'date', 'currency', 'amount', 'original'],
  import: ['account', 'statement'], match: ['entry'],
  schedule: ['account', 'description', 'amount', 'date', 'unit', 'interval', 'shortMonth', 'timeZone',
    'endRule', 'endsOn', 'count'],
  editSchedule: ['description', 'amount', 'date', 'unit', 'interval', 'shortMonth', 'timeZone',
    'endRule', 'endsOn', 'count'],
  resumeSchedule: ['missed'], postScheduled: ['description', 'amount'], stopSchedule: [], pauseSchedule: [], skipSchedule: [],
  preferences: ['currency'],
}
const controls: Record<string, FinanceFormControl> = {
  date: 'calendar', endsOn: 'calendar', opening: 'decimal', amount: 'decimal', unit: 'choice', currency: 'choice',
  count: 'integer', interval: 'integer', supplier: 'record', account: 'record', destination: 'record',
  receipt: 'record', entry: 'record', original: 'attachment', statement: 'statement', shortMonth: 'choice', missed: 'choice', endRule: 'choice',
}
const sources: Record<string, string> = { account: 'accounts', destination: 'accounts', supplier: 'suppliers',
  receipt: 'receipts', entry: 'transactions' }
const signedActions: CashAction[] = ['entry', 'schedule', 'editSchedule', 'postScheduled']
const scheduleOptions: Record<string, Record<string, string>> = { shortMonth: { lastDay: 'lastDay', skip: 'skipShortMonth' },
  missed: { review: 'review', skip: 'skipMissed' }, endRule: { never: 'neverEnd', date: 'endByDate', count: 'endByCount' } }
export function cashFormModel(action: CashAction, values: CashValues, t: CashText, selection?: FinanceCashRow)
  : FinanceFormModel {
  const fields: FinanceFormField[] = actionFields[action].filter(id => {
    if (id === 'entry' && action === 'match' && selection?.entryId) return false
    if (id === 'shortMonth') return values.unit === 'month' || values.unit === 'year'
    if (id === 'date' && action === 'editSchedule' && selection?.schedule && selection.nextDate
      && selection.nextDate <= selection.schedule.today) return false
    if (id === 'missed') return Boolean(selection?.schedule && selection.nextDate
      && selection.nextDate < selection.schedule.today)
    if (id === 'endsOn') return values.endRule === 'date'
    if (id === 'count') return values.endRule === 'count'
    return true
  }).map(id => {
    const options: FinanceOption[] = id === 'currency' ? FinanceCurrencySchema.options.map(c => ({ id: c, label: c }))
      : id === 'unit' ? ['day','week','month','year'].map(u => ({ id: u, label: t('cash.' + u) }))
      : Object.entries(scheduleOptions[id] ?? {}).map(([value, key]) => ({ id: value, label: t('cash.schedule.' + key) }))
    const hint = id === 'statement' ? t('cash.statementHint') : id === 'amount' && signedActions.includes(action)
      ? t('cash.signedHint') : id === 'original' ? t('cash.originalHint') : id === 'timeZone' ? t('cash.schedule.timeZoneHint') : undefined
    const key = id === 'date' && action === 'editSchedule' ? 'nextDate' :
      ['shortMonth', 'missed', 'timeZone', 'endRule'].includes(id) ? 'schedule.' + id : id
    return { id, label: t('cash.' + key), control: controls[id] ?? 'text', value: values[id] ?? '', options, hint,
      source: sources[id], required: !['supplier','receipt','reference'].includes(id)
        && !(action === 'preferences' && id === 'currency') }
  })
  const title = t('cash.action.' + (action === 'match' && selection?.entryId ? 'unmatch' : action))
  return { title, submitLabel: title, fields }
}
