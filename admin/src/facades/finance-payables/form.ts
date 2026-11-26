import { FINANCE_CURRENCY_PRECISION, FinanceCurrencySchema, FinanceMoneySchema } from '@nessie/schemas/finance-money'
import { FinancePayableCommandSchema, type FinancePayablePage } from '@nessie/schemas/finance-payables'
import type { FinanceFormField, FinanceFormModel } from '../../lib/interface/catalogue.generated'
import type { CashText } from '../finance-cash/presentation'

type Bill = NonNullable<FinancePayablePage['selectedBill']>
export type PayableEditor = { action: 'bill' } | { action: 'payment' | 'credit'; bill: Bill }
  | { action: 'reversal'; bill: Bill; adjustmentId: string }
type Values = Partial<Record<'reference' | 'date' | 'dueOn' | 'currency' | 'amount' | 'sourceReceiptId' | 'accountId', string>>
type FieldId = keyof Values
type PayableField = FinanceFormField & {
  id: FieldId
  minDate?: string
  currency?: Bill['total']['currency']
  decimalPlaces?: number
  maximumAmount?: string
}

export function payableFormModel(editor: PayableEditor, values: Values, t: CashText):
  Omit<FinanceFormModel, 'fields'> & { fields: PayableField[] } {
  const { action } = editor
  const chosenCurrency = FinanceCurrencySchema.safeParse(values.currency)
  const currency = action === 'bill'
    ? chosenCurrency.success ? chosenCurrency.data : undefined
    : editor.bill.total.currency
  const field = (id: FieldId, label: string, control: FinanceFormField['control'],
    details: Partial<Omit<PayableField, 'id' | 'label' | 'control' | 'value'>> = {}): PayableField =>
    ({ id, label, control, value: values[id] ?? '', required: true, options: [], ...details })
  const fields = [
    field('reference', t(action === 'reversal' ? 'payables.reversalReason' : 'cash.reference'), 'text', { maxLength: 240 }),
    field('date', t(action === 'bill' ? 'payables.issuedOn' : 'cash.date'), 'calendar',
      action === 'bill' ? {} : { minDate: editor.bill.issuedOn }),
  ]
  if (action === 'bill') {
    fields.push(field('dueOn', t('payables.dueOn'), 'calendar', { minDate: values.date }))
    fields.push(field('currency', t('cash.currency'), 'choice', {
      options: FinanceCurrencySchema.options.map(id => ({ id, label: id })),
    }))
  }
  if (action !== 'reversal') {
    const amountLabel = t('cash.amount')
    fields.push(field('amount', action === 'bill' ? amountLabel : amountLabel + ' (' + currency + ')', 'decimal', {
      maxLength: 22, currency, decimalPlaces: currency && FINANCE_CURRENCY_PRECISION[currency],
      maximumAmount: action === 'bill' ? undefined : editor.bill.due.amount,
    }))
  }
  if (action === 'bill')
    fields.push(field('sourceReceiptId', t('payables.source'), 'record', { required: false, source: 'receipts' }))
  if (action === 'payment') fields.push(field('accountId', t('cash.account'), 'record', { source: 'accounts', currency }))
  const label = t('payables.' + action)
  return { title: label, submitLabel: label, fields, ...(action === 'payment' && { notice: t('payables.paymentHelp') }) }
}

export function payableCommand(supplierId: string, editor: PayableEditor, values: Values) {
  const { action } = editor
  const { reference, date, amount, dueOn, currency, sourceReceiptId, accountId } = values
  if (action === 'bill') {
    if (date && dueOn && dueOn < date) throw new Error('invalid')
    return FinancePayableCommandSchema.parse({ action, supplierId, reference, issuedOn: date, dueOn,
      money: { currency, amount }, ...(sourceReceiptId && { sourceReceiptId }) })
  }
  if (date && date < editor.bill.issuedOn) throw new Error('invalid')
  const common = { action, billId: editor.bill.id, expectedRevision: editor.bill.revision, reference, date }
  if (action === 'reversal') return FinancePayableCommandSchema.parse({ ...common, adjustmentId: editor.adjustmentId })
  const money = FinanceMoneySchema.parse({ currency: editor.bill.total.currency, amount })
  return FinancePayableCommandSchema.parse(action === 'payment' ? { ...common, accountId, amount: money.amount }
    : { ...common, amount: money.amount })
}
