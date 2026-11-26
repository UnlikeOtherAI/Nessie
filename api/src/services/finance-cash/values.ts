import type { FinanceCashCommand } from '@nessie/schemas/finance-cash'
import { FinanceCurrencySchema, type FinanceCurrency } from '@nessie/schemas/finance-money'
import { getFinanceCurrencyPrecision, normalizeFinanceMoney } from '../finance-money/index.js'

export class FinanceCashError extends Error {
  constructor(readonly code: 'invalid' | 'not_found' | 'conflict') { super(code) }
}
export { cashDate, dayString, nextCashDate } from '@nessie/schemas/finance-cash'
export const cashCurrency = (value: string) => FinanceCurrencySchema.parse(value)
export const cashAmount = (currency: FinanceCurrency, value: { toFixed(places: number): string }) =>
  value.toFixed(getFinanceCurrencyPrecision(currency))
export const entryAmount = (currency: string, amount: string) => {
  const normalized = normalizeFinanceMoney({ currency: cashCurrency(currency), amount })
  if (!/[1-9]/.test(normalized.amount)) throw new FinanceCashError('invalid')
  return normalized.amount
}
export function receiptBytes(command: Extract<FinanceCashCommand, { action: 'receipt' }>) {
  const bytes = Buffer.from(command.original, 'base64')
  const signature = command.mime === 'application/pdf' ? '255044462d' : command.mime === 'image/png'
    ? '89504e470d0a1a0a' : 'ffd8ff'
  if (bytes.length === 0 || bytes.length > 5 * 1024 * 1024 || bytes.toString('base64') !== command.original
    || !bytes.subarray(0, signature.length / 2).equals(Buffer.from(signature, 'hex'))
    || /[\\/\u0000-\u001f\u007f]/.test(command.filename)) throw new FinanceCashError('invalid')
  return bytes
}
