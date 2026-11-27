import { FinanceReceiptTaxTreatmentSchema, type FinanceCashReceiptLineInput } from '@nessie/schemas/finance-cash'
import type { FinanceFormModel } from '../../lib/interface/catalogue.generated'
import { financeField, type FinanceField, type FinanceText } from '../finance-presentation'

export type ReceiptLineField = keyof FinanceCashReceiptLineInput
type ReceiptLineForm = Omit<FinanceFormModel, 'fields'> & { fields: FinanceField<ReceiptLineField>[] }

export function cashReceiptLineForm(line: FinanceCashReceiptLineInput, t: FinanceText, save: string): ReceiptLineForm {
  const required = { required: true }
  const decimal = { ...required, control: 'decimal' as const }
  const fields: ReceiptLineForm['fields'] = [
    financeField('description', t('cash.description'), line.description, { ...required, maxLength: 240 }),
    financeField('quantity', t('cash.receiptLines.quantity'), line.quantity, decimal),
    financeField('unitPrice', t('cash.receiptLines.unitPrice'), line.unitPrice, decimal),
    financeField('treatment', t('cash.receiptLines.taxTreatment'), line.treatment, {
      ...required, control: 'choice', options: FinanceReceiptTaxTreatmentSchema.options.map(option =>
        ({ id: option, label: t('cash.receiptLines.tax.' + option) })),
    }),
  ]
  if (line.treatment === 'standard')
    fields.push(financeField('rate', t('cash.receiptLines.rate'), line.rate ?? '', decimal))
  return { title: t('cash.receiptLines.title'), submitLabel: save, fields }
}

export function changeCashReceiptLine(
  line: FinanceCashReceiptLineInput, field: ReceiptLineField, value: string,
): FinanceCashReceiptLineInput {
  if (field === 'treatment') {
    const treatment = FinanceReceiptTaxTreatmentSchema.parse(value)
    return { ...line, treatment, rate: treatment === 'standard' ? line.rate ?? '' : null }
  }
  return { ...line, [field]: value }
}
