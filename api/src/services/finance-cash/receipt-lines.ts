import type { Prisma } from '@prisma/client'
import { FinanceCashReceiptLineEvidenceSchema, type FinanceCashReceiptLineInput } from '@nessie/schemas/finance-cash'
import { FINANCE_MONEY_POLICY_VERSION, type FinanceCurrency } from '@nessie/schemas/finance-money'
import { calculateFinanceInvoice } from '../finance-money/index.js'
import { cashAmount, FinanceCashError } from './values.js'

export function readReceiptLines(
  currency: FinanceCurrency, rows: Prisma.JsonValue | null, total: Prisma.Decimal | null,
) {
  return FinanceCashReceiptLineEvidenceSchema.parse({
    rows: rows ?? [], total: total ? cashAmount(currency, total) : null,
  })
}

export function calculateReceiptLines(currency: FinanceCurrency, lines: FinanceCashReceiptLineInput[]) {
  if (!lines.length) return { total: null, rows: [] }
  const result = calculateFinanceInvoice({ currency, policyVersion: FINANCE_MONEY_POLICY_VERSION,
    lines: lines.map((line, index) => ({
      lineId: String(index + 1), quantity: line.quantity, unitPrice: line.unitPrice, discountPercent: '0',
      tax: line.rate === null ? { mode: 'none' } : {
        mode: line.priceBasis ?? 'exclusive', components: [{ componentId: 'vat', ratePercent: line.rate }],
      },
    })),
  })
  const evidence = FinanceCashReceiptLineEvidenceSchema.safeParse({
    total: result.grossAmount,
    rows: lines.map((line, index) => {
      const { netAmount, grossAmount, taxComponents: [vat] } = result.lines[index]!
      return { ...line, netAmount, grossAmount, ...(vat && { taxAmount: vat.amount }) }
    }),
  })
  if (!evidence.success) throw new FinanceCashError('invalid')
  return evidence.data
}
