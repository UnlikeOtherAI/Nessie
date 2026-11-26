import type { FinanceCashCommand, FinanceCashReceiptDetail, FinanceCashRow } from '@nessie/schemas/finance-cash'
import { FinanceCurrencySchema } from '@nessie/schemas/finance-money'
import type { FinanceFormControl, FinanceFormField, FinanceFormModel, FinanceOption } from '../../lib/interface/catalogue.generated'
import type { CashText } from './presentation'

export type CashAction = FinanceCashCommand['action']
export type CashValues = Record<string, string>
const actionFields: Record<CashAction, string[]> = {
  account: ['name', 'currency', 'date', 'opening'], entry: ['account', 'date', 'description', 'amount', 'supplier', 'receipt'],
  transfer: ['account', 'destination', 'date', 'description', 'amount'], supplier: ['name', 'reference'],
  receipt: ['original', 'description', 'receiptNumber', 'supplier', 'date', 'currency', 'amount'],
  editReceipt: ['description', 'receiptNumber', 'supplier', 'date', 'currency', 'amount'],
  postReceipt: ['account', 'date'], voidReceipt: ['date', 'reason'],
  import: ['account', 'statement'], match: ['entry'], schedule: ['account', 'description', 'amount', 'date', 'unit', 'interval', 'endsOn', 'count'],
  postScheduled: [], stopSchedule: [], preferences: ['currency'],
}
const controls: Record<string, FinanceFormControl> = {
  date: 'calendar', endsOn: 'calendar', opening: 'decimal', amount: 'decimal', unit: 'choice', currency: 'choice',
  count: 'integer', interval: 'integer', supplier: 'record', account: 'record', destination: 'record',
  receipt: 'record', entry: 'record', original: 'attachment', statement: 'statement',
}
const sources: Record<string, string> = { account: 'accounts', destination: 'accounts', supplier: 'suppliers',
  receipt: 'receipts', entry: 'transactions' }
export function cashFormDefaults(action: CashAction, preferredCurrency: string | null,
  receipt?: FinanceCashReceiptDetail): CashValues {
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

export function cashFormModel(action: CashAction, values: CashValues, t: CashText, selection?: FinanceCashRow,
  receipt?: FinanceCashReceiptDetail): FinanceFormModel {
  const fields: FinanceFormField[] = actionFields[action].filter(id => {
    if (action === 'match' && selection?.entryId && id === 'entry') return false
    return !(id === 'date' && action === 'voidReceipt' && !receipt?.movement)
  }).map(id => {
    const options: FinanceOption[] = id === 'currency' ? FinanceCurrencySchema.options.map(c => ({ id: c, label: c }))
      : id === 'unit' ? ['day','week','month','year'].map(u => ({ id: u, label: t('cash.' + u) })) : []
    const hint = id === 'statement' ? t('cash.statementHint') : id === 'amount' && (action === 'entry' || action === 'schedule')
      ? t('cash.signedHint') : id === 'original' ? t('cash.originalHint') : undefined
    const label = id === 'date' && action === 'postReceipt' ? 'paidDate'
      : id === 'date' && action === 'voidReceipt' ? 'correctionDate' : id
    return { id, label: t('cash.' + label), control: controls[id] ?? 'text', value: values[id] ?? '', options, hint,
      source: sources[id], required: !['supplier','receipt','reference','receiptNumber','endsOn','count'].includes(id)
        && !(action === 'preferences' && id === 'currency') }
  })
  const title = t('cash.action.' + (action === 'match' && selection?.entryId ? 'unmatch' : action))
  return { title, submitLabel: title, fields }
}
