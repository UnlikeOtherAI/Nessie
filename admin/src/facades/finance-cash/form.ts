import type { FinanceCashCommand, FinanceCashReceiptDetail, FinanceCashRow } from '@nessie/schemas/finance-cash'
import { FinanceCurrencySchema } from '@nessie/schemas/finance-money'
import type { FinanceFormControl, FinanceFormField, FinanceFormModel, FinanceOption } from '../../lib/interface/catalogue.generated'
import type { CashText } from './presentation'

export type CashAction = Exclude<FinanceCashCommand['action'], `statement${string}` | 'matchReceipt' | 'detachReceipt' | 'setReceiptLines'>
export type CashValues = Record<string, string>
type CashFormPresentation = FinanceFormModel & { context?: string; notice?: string }
export const cashScheduleRecurrenceValues = (values: CashValues) => ({
  unit: values.unit, interval: Number(values.interval),
  endsOn: values.endRule === 'date' ? values.endsOn : null,
  count: values.endRule === 'count' ? Number(values.count) : null,
  timeZone: values.timeZone, shortMonth: values.shortMonth,
})
const actionFields: Record<CashAction, string[]> = {
  account: ['name', 'currency', 'date', 'opening'], entry: ['account', 'date', 'description', 'amount', 'supplier', 'receipt'],
  transfer: ['account', 'destination', 'date', 'description', 'amount'], supplier: ['name', 'reference'],
  receipt: ['original', 'description', 'receiptNumber', 'supplier', 'date', 'currency', 'amount'],
  editReceipt: ['description', 'receiptNumber', 'supplier', 'date', 'currency', 'amount'],
  postReceipt: ['account', 'date'], voidReceipt: ['date', 'reason'],
  import: ['account', 'statement'], match: ['entry'],
  schedule: ['account', 'description', 'amount', 'date', 'unit', 'interval', 'shortMonth', 'timeZone',
    'endRule', 'endsOn', 'count'],
  editSchedule: ['description', 'amount', 'date', 'unit', 'interval', 'shortMonth', 'timeZone',
    'endRule', 'endsOn', 'count'],
  resumeSchedule: ['missed'], postScheduled: ['description', 'amount'], stopSchedule: [], pauseSchedule: [], skipSchedule: [],
  preferences: ['currency'],
  renameAccount: ['name'], archiveAccount: [], reactivateAccount: [], reverseEntry: ['date', 'description'],
}
const controls: Record<string, FinanceFormControl> = {
  date: 'calendar', endsOn: 'calendar', opening: 'decimal', amount: 'decimal', unit: 'choice', currency: 'choice',
  count: 'integer', interval: 'integer', supplier: 'record', account: 'record', destination: 'record',
  receipt: 'record', entry: 'record', original: 'attachment', statement: 'statement', shortMonth: 'choice', missed: 'choice', endRule: 'choice',
}
const sources: Record<string, string> = { account: 'accounts', destination: 'accounts', supplier: 'suppliers',
  receipt: 'receipts', entry: 'transactions' }
export function cashFormDefaults(action: CashAction, preferredCurrency: string | null,
  receipt?: FinanceCashReceiptDetail): CashValues & { date: string } {
  const today = new Date().toLocaleDateString('sv-SE')
  const initial = { date: today, currency: preferredCurrency ?? '', interval: '1', unit: 'month', opening: '0' }
  if (!receipt) return initial
  if (action === 'editReceipt') return { ...initial, date: receipt.date, currency: receipt.money.currency,
    amount: receipt.money.amount, description: receipt.label, supplier: receipt.supplierId ?? '',
    receiptNumber: receipt.receiptNumber }
  if (action === 'postReceipt') return { ...initial, date: receipt.date }
  if (action === 'voidReceipt' && receipt.movement?.date && receipt.movement.date > today) return { ...initial, date: receipt.movement.date }
  return initial
}

const signedActions: CashAction[] = ['entry', 'schedule', 'editSchedule', 'postScheduled']
const scheduleOptions: Record<string, Record<string, string>> = { shortMonth: { lastDay: 'lastDay', skip: 'skipShortMonth' },
  missed: { review: 'review', skip: 'skipMissed' }, endRule: { never: 'neverEnd', date: 'endByDate', count: 'endByCount' } }
export function cashFormModel(action: CashAction, values: CashValues, t: CashText, selection?: FinanceCashRow,
  receipt?: FinanceCashReceiptDetail)
  : CashFormPresentation {
  const fields: FinanceFormField[] = actionFields[action].filter(id => {
    if (id === 'date' && action === 'voidReceipt' && !receipt?.movement) return false
    if (id === 'account' && selection && (action === 'entry' || action === 'transfer')) return false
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
    const key = id === 'date' && action === 'postReceipt' ? 'paidDate' : id === 'date' && action === 'voidReceipt'
      ? 'correctionDate' : id === 'description' && action === 'reverseEntry' ? 'reversalReason' : id === 'date' && action === 'editSchedule' ? 'nextDate' :
      ['shortMonth', 'missed', 'timeZone', 'endRule'].includes(id) ? 'schedule.' + id : id
    return { id, label: t('cash.' + key), control: controls[id] ?? 'text', value: values[id] ?? '', options, hint,
      source: sources[id], required: !['supplier','receipt','reference','receiptNumber'].includes(id)
        && !(action === 'preferences' && id === 'currency') }
  })
  const transfer = Boolean(selection?.transferEntryId)
  const name = action === 'match' && selection?.entryId ? 'unmatch'
    : action === 'reverseEntry' && transfer ? 'reverseTransfer' : action
  const title = t('cash.action.' + name)
  const notice = action === 'archiveAccount' ? t('cash.archiveHint')
    : action === 'reverseEntry' ? t(transfer ? 'cash.reverseTransferHint' : 'cash.reverseHint') : undefined
  return { title, submitLabel: title, fields, context: selection?.title, notice }
}
