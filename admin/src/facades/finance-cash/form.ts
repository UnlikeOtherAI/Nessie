import type { FinanceCashCommand, FinanceCashRow } from '@nessie/schemas/finance-cash'
import { FinanceCurrencySchema } from '@nessie/schemas/finance-money'
import type { FinanceFormControl, FinanceFormField, FinanceFormModel, FinanceOption } from '../../lib/interface/catalogue.generated'
import type { CashText } from './presentation'

export type CashAction = Exclude<FinanceCashCommand['action'], `statement${string}`>
export type CashValues = Record<string, string>
const actionFields: Record<CashAction, string[]> = {
  account: ['name', 'currency', 'date', 'opening'], entry: ['account', 'date', 'description', 'amount', 'supplier', 'receipt'],
  transfer: ['account', 'destination', 'date', 'description', 'amount'], supplier: ['name', 'reference'],
  receipt: ['description', 'supplier', 'date', 'currency', 'amount', 'original'],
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
export function cashFormModel(
  action: CashAction, values: CashValues, t: CashText, selection?: FinanceCashRow,
): FinanceFormModel {
  const fields: FinanceFormField[] = actionFields[action].filter(id => !(action === 'match' && selection?.entryId && id === 'entry')).map(id => {
    const options: FinanceOption[] = id === 'currency' ? FinanceCurrencySchema.options.map(c => ({ id: c, label: c }))
      : id === 'unit' ? ['day','week','month','year'].map(u => ({ id: u, label: t('cash.' + u) })) : []
    const hint = id === 'statement' ? t('cash.statementHint') : id === 'amount' && (action === 'entry' || action === 'schedule')
      ? t('cash.signedHint') : id === 'original' ? t('cash.originalHint') : undefined
    return { id, label: t('cash.' + id), control: controls[id] ?? 'text', value: values[id] ?? '', options, hint,
      source: sources[id], required: !['supplier','receipt','reference','endsOn','count'].includes(id)
        && !(action === 'preferences' && id === 'currency') }
  })
  const title = t('cash.action.' + (action === 'match' && selection?.entryId ? 'unmatch' : action))
  return { title, submitLabel: title, fields }
}
