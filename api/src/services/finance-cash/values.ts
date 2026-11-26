import type { FinanceCashCommand } from '@nessie/schemas/finance-cash'
import { FinanceCurrencySchema, type FinanceCurrency } from '@nessie/schemas/finance-money'
import { getFinanceCurrencyPrecision, normalizeFinanceMoney } from '../finance-money/index.js'

export class FinanceCashError extends Error {
  constructor(readonly code: 'invalid' | 'not_found' | 'conflict' | 'account_archived' | 'account_has_schedules'
    | 'matched_entry' | 'reversed_entry') { super(code) }
}
export const cashDate = (value: string) => new Date(value + 'T00:00:00.000Z')
export const dayString = (value: Date) => value.toISOString().slice(0, 10)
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
/** Anchor monthly and yearly repetitions to the first date across short months and leap years. */
export function nextCashDate(current: Date, startsOn: Date, unit: string, interval: number): Date {
  const next = new Date(current)
  if (unit === 'day' || unit === 'week') {
    next.setUTCDate(next.getUTCDate() + interval * (unit === 'week' ? 7 : 1))
  } else {
    next.setUTCDate(1)
    next.setUTCMonth(next.getUTCMonth() + interval * (unit === 'year' ? 12 : 1))
    const lastDay = new Date(next)
    lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0)
    next.setUTCDate(Math.min(startsOn.getUTCDate(), lastDay.getUTCDate()))
  }
  return next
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
