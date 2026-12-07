import { FINANCE_RECEIPT_MAX_BYTES, type FinanceCashCommand } from '@nessie/schemas/finance-cash'
import { FinanceCurrencySchema, type FinanceCurrency } from '@nessie/schemas/finance-money'
import { getFinanceCurrencyPrecision, normalizeFinanceMoney } from '../finance-money/index.js'

export class FinanceCashError extends Error {
  constructor(readonly code: 'invalid' | 'not_found' | 'conflict' | 'account_archived' | 'account_has_schedules'
    | 'duplicate_receipt' | 'receipt_line_total' | 'receipt_upgrade_required' | 'matched_receipt' | 'receipt_currency'
    | 'closed_period' | 'matched_entry' | 'reversed_entry' | 'receipt_file' | 'receipt_credits'
    | 'storage_quota' | 'duplicate_supplier' | 'supplier_reference_conflict',
    readonly relatedReceiptId?: string) { super(code) }
}
export { cashDate, dayString, nextCashDate } from '@nessie/schemas/finance-cash'
export const cashCurrency = (value: string) => FinanceCurrencySchema.parse(value)
export const cashAmount = (currency: FinanceCurrency, value: { toFixed(places: number): string }) =>
  value.toFixed(getFinanceCurrencyPrecision(currency))
export const amountWithCurrency = (code: string, value: { toFixed(places: number): string }) => {
  const currency = cashCurrency(code)
  return { currency, amount: cashAmount(currency, value) }
}
export const entryAmount = (currency: string, amount: string) => {
  const normalized = normalizeFinanceMoney({ currency: cashCurrency(currency), amount })
  if (!/[1-9]/.test(normalized.amount)) throw new FinanceCashError('invalid')
  return normalized.amount
}
export function receiptBytes(command: Pick<Extract<FinanceCashCommand, { action: 'receipt' }>, 'original' | 'mime' | 'filename'>) {
  const bytes = Buffer.from(command.original, 'base64')
  const signature = command.mime === 'application/pdf' ? '255044462d' : command.mime === 'image/png'
    ? '89504e470d0a1a0a' : 'ffd8ff'
  if (bytes.toString('base64') !== command.original || /[\\/\u0000-\u001f\u007f]/.test(command.filename)) {
    throw new FinanceCashError('invalid')
  }
  // Contents that are not the claimed type, or too large, name the file as the thing to change.
  if (bytes.length === 0 || bytes.length > FINANCE_RECEIPT_MAX_BYTES
    || !bytes.subarray(0, signature.length / 2).equals(Buffer.from(signature, 'hex'))) {
    throw new FinanceCashError('receipt_file')
  }
  return bytes
}
