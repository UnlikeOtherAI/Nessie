import { FINANCE_CURRENCY_PRECISION, FinanceCurrencySchema, FinanceMoneySchema } from '@nessie/schemas/finance-money'
import { FinancePayableCommandSchema, type FinancePayableEntry, type FinancePayablePage } from '@nessie/schemas/finance-payables'
import type { FinanceFormField, FinanceFormModel } from '../../lib/interface/catalogue.generated'
import type { CashText } from '../finance-cash/presentation'

type Bill = NonNullable<FinancePayablePage['selectedBill']>
export type PayableEditor = { action: 'bill' } | { action: 'payment' | 'credit' | 'voidBill'; bill: Bill }
  | { action: 'reversal' | 'reverseCredit'; bill: Bill; adjustmentId: string; allocation?: boolean }
type Values = Partial<Record<'reference' | 'date' | 'dueOn' | 'currency' | 'amount' | 'sourceReceiptId' | 'accountId', string>>
type FieldId = keyof Values
type PayableField = FinanceFormField & { id: FieldId; currency?: Bill['total']['currency'] }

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
  const correction = action === 'reversal' || action === 'reverseCredit' || action === 'voidBill'
  const reason = action === 'voidBill' ? 'payables.voidReason' : 'payables.reversalReason'
  const fields = [
    field('reference', t(correction ? reason : 'cash.reference'), 'text', { maxLength: 240 }),
    field('date', t(action === 'bill' ? 'payables.issuedOn' : 'cash.date'), 'calendar',
      action === 'bill' ? {} : { minDate: editor.bill.issuedOn }),
  ]
  if (action === 'bill') {
    fields.push(field('dueOn', t('payables.dueOn'), 'calendar', { minDate: values.date }))
    fields.push(field('currency', t('cash.currency'), 'choice', {
      options: FinanceCurrencySchema.options.map(id => ({ id, label: id })),
    }))
  }
  if (!correction) {
    const amountLabel = t('cash.amount')
    fields.push(field('amount', action === 'bill' ? amountLabel : amountLabel + ' (' + currency + ')', 'decimal', {
      maxLength: 22, currency, decimalPlaces: currency && FINANCE_CURRENCY_PRECISION[currency],
      maximumAmount: action === 'payment' || action === 'credit' ? editor.bill.due.amount : undefined,
    }))
  }
  if (action === 'bill')
    fields.push(field('sourceReceiptId', t('payables.source'), 'record', { required: false, source: 'receipts' }))
  if (action === 'payment') fields.push(field('accountId', t('cash.account'), 'record', { source: 'accounts', currency }))
  const detaching = action === 'reversal' && editor.allocation
  const label = t(detaching ? 'payables.detachDebit' : 'payables.' + action)
  const notice = action === 'payment' ? t('payables.paymentHelp') : action === 'voidBill' ? t('payables.voidHelp') : undefined
  return { title: label, submitLabel: label, fields, notice: detaching ? t('payables.detachDebitHelp') : notice }
}

export function payableCommand(supplierId: string, editor: PayableEditor, values: Values, debit?: FinancePayableEntry) {
  const { action } = editor
  const { reference, date, amount, dueOn, currency, sourceReceiptId, accountId } = values
  if (action === 'bill') {
    if (date && dueOn && dueOn < date) throw new Error('invalid')
    return FinancePayableCommandSchema.parse({ action, supplierId, reference, issuedOn: date, dueOn,
      money: { currency, amount }, ...(sourceReceiptId && { sourceReceiptId }) })
  }
  if (action === 'payment' && debit) return FinancePayableCommandSchema.parse({
    action, billId: editor.bill.id, expectedRevision: editor.bill.revision, reference,
    date: debit.date, accountId: debit.accountId, amount: debit.money.amount, existingEntryId: debit.id,
  })
  if (date && date < editor.bill.issuedOn) throw new Error('invalid')
  const common = { action, billId: editor.bill.id, expectedRevision: editor.bill.revision, reference, date }
  if (action === 'reversal' || action === 'reverseCredit')
    return FinancePayableCommandSchema.parse({ ...common, adjustmentId: editor.adjustmentId })
  if (action === 'voidBill') return FinancePayableCommandSchema.parse(common)
  const money = FinanceMoneySchema.parse({ currency: editor.bill.total.currency, amount })
  return FinancePayableCommandSchema.parse(action === 'payment' ? { ...common, accountId, amount: money.amount }
    : { ...common, amount: money.amount })
}
