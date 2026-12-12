import type { FinanceCashCommand, FinanceCashReceiptDetail, FinanceCashRow } from '@nessie/schemas/finance-cash'
import { FinanceCurrencySchema } from '@nessie/schemas/finance-money'
import type { FinanceFormControl, FinanceFormField, FinanceFormModel, FinanceOption } from '../../lib/interface/catalogue.generated'
import type { CashText } from './presentation'

export type CashAction = Exclude<FinanceCashCommand['action'],
  `statement${string}` | 'match' | 'matchGroup' | 'matchReceipt' | 'detachReceipt' | 'setReceiptLines' | 'categoriseReceipt'>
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
  transfer: ['account', 'destination', 'date', 'description', 'amount', 'receivedAmount', 'feeAmount'],
  createTemplate: ['templateKind', 'name', 'account', 'destination', 'description', 'amount', 'supplier', 'category'],
  editTemplate: ['templateKind', 'name', 'account', 'destination', 'description', 'amount', 'supplier', 'category'],
  archiveTemplate: [], supplier: ['name', 'reference'],
  receipt: ['original', 'merchant', 'description', 'receiptNumber', 'supplier', 'date', 'currency', 'amount', 'vatAmount', 'suggestCategory'],
  editReceipt: ['merchant', 'description', 'receiptNumber', 'supplier', 'date', 'currency', 'amount', 'vatAmount'],
  postReceipt: ['account', 'date'], voidReceipt: ['date', 'reason'],
  import: ['account', 'statement'],
  schedule: ['scheduleKind', 'account', 'destination', 'description', 'amount', 'receivedAmount', 'feeAmount', 'date', 'unit', 'interval', 'shortMonth', 'timeZone',
    'endRule', 'endsOn', 'count'],
  editSchedule: ['description', 'amount', 'receivedAmount', 'feeAmount', 'date', 'unit', 'interval', 'shortMonth', 'timeZone',
    'endRule', 'endsOn', 'count'],
  resumeSchedule: ['missed'], postScheduled: ['description', 'amount', 'receivedAmount', 'feeAmount'], stopSchedule: [], pauseSchedule: [], skipSchedule: [],
  preferences: ['currency'],
  renameAccount: ['name'], archiveAccount: [], reactivateAccount: [], reverseEntry: ['date', 'description'],
}
const controls: Record<string, FinanceFormControl> = {
  vatAmount: 'decimal', date: 'calendar', endsOn: 'calendar', opening: 'decimal', amount: 'decimal', unit: 'choice', currency: 'choice',
  receivedAmount: 'decimal', feeAmount: 'decimal', templateKind: 'choice', scheduleKind: 'choice', category: 'choice',
  count: 'integer', interval: 'integer', supplier: 'record', account: 'record', destination: 'record',
  receipt: 'record', original: 'attachment', statement: 'statement', shortMonth: 'choice', missed: 'choice', endRule: 'choice',
}
const sources: Record<string, string> = { account: 'accounts', destination: 'accounts', supplier: 'suppliers',
  receipt: 'receipts' }
export function cashFormDefaults(action: CashAction, preferredCurrency: string | null,
  receipt?: FinanceCashReceiptDetail): CashValues & { date: string } {
  const today = new Date().toLocaleDateString('sv-SE')
  const initial = { date: today, currency: preferredCurrency ?? '', interval: '1', unit: 'month', opening: '0' }
  if (!receipt) return initial
  if (action === 'editReceipt') return { ...initial, date: receipt.date, currency: receipt.money.currency,
    amount: receipt.money.amount, description: receipt.label, supplier: receipt.supplierId ?? '',
    receiptNumber: receipt.receiptNumber, merchant: receipt.merchant ?? '', vatAmount: receipt.vatAmount ?? '' }
  if (action === 'postReceipt') return { ...initial, date: receipt.date }
  if (action === 'voidReceipt' && receipt.movement?.date && receipt.movement.date > today) return { ...initial, date: receipt.movement.date }
  return initial
}

const signedActions: CashAction[] = ['entry', 'schedule', 'editSchedule', 'postScheduled']
const scheduleOptions: Record<string, Record<string, string>> = { shortMonth: { lastDay: 'lastDay', skip: 'skipShortMonth' },
  missed: { review: 'review', skip: 'skipMissed' }, endRule: { never: 'neverEnd', date: 'endByDate', count: 'endByCount' } }
export function cashFormModel(action: CashAction, values: CashValues, t: CashText, selection?: FinanceCashRow,
  receipt?: FinanceCashReceiptDetail, context?: {
    sourceCurrency?: string; destinationCurrency?: string; categories?: FinanceOption[]; fromTemplate?: boolean
  }): CashFormPresentation {
  const templateEditor = action === 'createTemplate' || action === 'editTemplate'
  const transferForm = action === 'transfer' || values.templateKind === 'transfer' || values.scheduleKind === 'transfer'
    || Boolean(selection?.schedule && selection.destinationId)
  const fields: FinanceFormField[] = [
    ...actionFields[action],
    ...(action === 'entry' && context?.fromTemplate ? ['category'] : []),
  ].filter(id => {
    if (id === 'destination') return transferForm
    if (id === 'receivedAmount') return transferForm && Boolean(context?.sourceCurrency && context.destinationCurrency
      && context.sourceCurrency !== context.destinationCurrency)
    if (id === 'feeAmount') return transferForm
    if (templateEditor && transferForm && (id === 'category' || id === 'supplier')) return false
    if (action === 'entry' && id === 'receipt' && context?.fromTemplate) return false
    if (id === 'date' && action === 'voidReceipt' && !receipt?.movement) return false
    if (id === 'account' && selection && (action === 'entry' || action === 'transfer')) return false
    if (id === 'shortMonth') return values.unit === 'month' || values.unit === 'year'
    if (id === 'date' && action === 'editSchedule' && selection?.schedule && selection.nextDate
      && selection.nextDate <= selection.schedule.today) return false
    if (id === 'missed') return Boolean(selection?.schedule && selection.nextDate
      && selection.nextDate < selection.schedule.today)
    if (id === 'endsOn') return values.endRule === 'date'
    if (id === 'count') return values.endRule === 'count'
    return true
  }).map(id => {
    if (id === 'suggestCategory') return {
      id, label: t('cash.receiptCategory.suggest'), control: 'choice', required: false,
      value: values[id] || 'no', hint: t('cash.receiptCategory.readNotice'),
      options: [{ id: 'no', label: t('cash.receiptCategory.skipOnUpload') },
        { id: 'yes', label: t('cash.receiptCategory.suggest') }],
    }
    const options: FinanceOption[] = id === 'currency' ? FinanceCurrencySchema.options.map(c => ({ id: c, label: c }))
      : id === 'unit' ? ['day','week','month','year'].map(u => ({ id: u, label: t('cash.' + u) }))
      : id === 'category' ? context?.categories ?? []
      : id === 'templateKind' ? ['income', 'expense', 'transfer'].map(id => ({ id, label: t('cash.template.' + id) }))
      : id === 'scheduleKind' ? ['entry', 'transfer'].map(id => ({ id, label: t('cash.template.' + id) }))
      : Object.entries(scheduleOptions[id] ?? {}).map(([value, key]) => ({ id: value, label: t('cash.schedule.' + key) }))
    const hint = id === 'receivedAmount' ? t('cash.receivedAmountHelp') : id === 'statement' ? t('cash.statementHint') : id === 'amount' && !transferForm && (signedActions.includes(action) || (templateEditor && values.templateKind === 'expense'))
      ? t('cash.signedHint') : id === 'original' ? t('cash.originalHint') : id === 'timeZone' ? t('cash.schedule.timeZoneHint') : undefined
    const key = id === 'date' && action === 'postReceipt' ? 'paidDate' : id === 'date' && action === 'voidReceipt'
      ? 'correctionDate' : id === 'description' && action === 'reverseEntry' ? 'reversalReason' : id === 'date' && action === 'editSchedule' ? 'nextDate' :
      id === 'supplier' && (action === 'receipt' || action === 'editReceipt') ? 'savedSupplier' :
      ['shortMonth', 'missed', 'timeZone', 'endRule'].includes(id) ? 'schedule.' + id : id
    const currency = id === 'receivedAmount' ? context?.destinationCurrency
      : id === 'feeAmount' || (id === 'amount' && (transferForm || templateEditor)) ? context?.sourceCurrency : undefined
    const label = t('cash.' + key)
    return { id, label: currency ? label + ' (' + currency + ')' : label, control: controls[id] ?? 'text', value: values[id] ?? '', options, hint,
      source: sources[id], required: !['merchant','vatAmount','supplier','receipt','reference','receiptNumber','feeAmount','category'].includes(id)
        && !(templateEditor && id === 'amount')
        && !(action === 'preferences' && id === 'currency') }
  })
  const transfer = Boolean(selection?.transferEntryId || selection?.transferFeeForId)
  const name = action === 'reverseEntry' && transfer ? 'reverseTransfer' : action
  const title = t('cash.action.' + name)
  const notice = action === 'archiveTemplate' ? t('cash.template.archiveHelp') : action === 'archiveAccount' ? t('cash.archiveHint')
    : action === 'supplier' ? t('cash.supplierReferenceHelp')
    : action === 'reverseEntry' ? [t(transfer ? 'cash.reverseTransferHint' : 'cash.reverseHint'),
      selection?.transferFeeId || selection?.transferFeeForId ? t('cash.reverseFeeHelp') : undefined].filter(Boolean).join(' ') : undefined
  return { title, submitLabel: title, fields, context: selection?.title, notice }
}
