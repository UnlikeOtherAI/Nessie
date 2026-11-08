import { lineTotals, minorUnits, type Invoice } from './business-model'
import { financeField, type FinanceSession } from './finance-records'
import { receiptDecimal } from './receipt-decimal'

export type CreditLineDifference = {
  originalLineId: string; netMinor?: number; taxMinor?: number; creditedQuantity?: string
}
export const creditQuantityField = (lineId: string): string => `credit-quantity:${lineId}`
export const creditLineFields = (lineId: string, index: number): [string, string] => index
  ? [`credit-net:${lineId}`, `credit-tax:${lineId}`] : ['credit-net', 'credit-tax']
const reduction = (value: number | undefined): number | undefined =>
  value === undefined ? undefined : value ? -value : 0
export const prepareCreditLines = (session: FinanceSession, invoice: Invoice): CreditLineDifference[] =>
  invoice.lines.map((line, index) => {
    const [net, tax] = creditLineFields(line.id, index)
    const quantity = financeField(session, 'invoice_credit', creditQuantityField(line.id)).trim()
    return { originalLineId: line.id,
      ...quantity ? { creditedQuantity: quantity } : {},
      netMinor: reduction(minorUnits(financeField(session, 'invoice_credit', net, '0.00'))),
      taxMinor: reduction(minorUnits(financeField(session, 'invoice_credit', tax, '0.00'))) }
  })
export const creditLineTotal = (lines: CreditLineDifference[], key: 'netMinor' | 'taxMinor'): number | undefined => {
  if (lines.some(line => line[key] === undefined || !Number.isSafeInteger(line[key]))) return undefined
  const total = lines.reduce((sum, line) => sum + line[key]!, 0)
  return Number.isSafeInteger(total) ? total : undefined
}
const quantityUnits = (text: string): bigint | undefined => {
  const quantity = receiptDecimal(text, 4)
  return quantity && quantity.numerator > 0n ? quantity.numerator * 10000n / quantity.denominator : undefined
}
export const creditLineIssues = (invoice: Invoice, lines: CreditLineDifference[] | undefined,
  prior: CreditLineDifference[]): Record<string, string> => {
  const errors: Record<string, string> = {}
  if (!lines || lines.length !== invoice.lines.length
    || new Set(lines.map(line => line.originalLineId)).size !== lines.length
    || lines.some(line => !invoice.lines.some(original => original.id === line.originalLineId))) {
    return { 'credit-net': 'creditDocuments.breakdownError' }
  }
  for (const [index, original] of invoice.lines.entries()) {
    const line = lines.find(line => line.originalLineId === original.id)!, originalAmounts = lineTotals(original)
    const fields = creditLineFields(original.id, index)
    if (line.creditedQuantity !== undefined) {
      const quantity = quantityUnits(line.creditedQuantity), originalQuantity = quantityUnits(original.quantity)
      const previous = prior.filter(item => item.originalLineId === original.id && item.creditedQuantity !== undefined)
        .reduce((sum, item) => sum + (quantityUnits(item.creditedQuantity!) ?? 0n), 0n)
      if (quantity === undefined || originalQuantity === undefined || quantity > originalQuantity - previous) {
        errors[creditQuantityField(original.id)] = 'creditDocuments.quantityError'
      }
    }
    for (const [key, field, maximum] of [['netMinor', fields[0], originalAmounts.net],
      ['taxMinor', fields[1], originalAmounts.tax]] as const) {
      const previous = prior.filter(item => item.originalLineId === original.id)
        .reduce((sum, item) => sum - (item[key] ?? 0), 0)
      if (line[key] === undefined || !Number.isSafeInteger(line[key]) || line[key]! > 0
        || -line[key]! > maximum - previous) errors[field] = 'creditDocuments.lineAmountError'
    }
  }
  return errors
}
