import type { Prisma } from '@prisma/client'
import {
  FinanceExchangeRateSchema, type FinanceConversion, type FinanceExchangeRate,
} from '@nessie/schemas/finance-reporting'
import type { FinanceCurrency, FinanceMoney } from '@nessie/schemas/finance-money'
import {
  FinanceMoneyError, decimalUnits, financeMoneyFromMinorUnits, financeMoneyToMinorUnits,
  getFinanceCurrencyPrecision, normalizeFinanceMoney, roundHalfUp,
} from '../finance-money/exact.js'
import { cashDate, dayString } from '../finance-cash/values.js'

export const exchangeRateRecord = (row: {
  id: string; fromCurrency: string; toCurrency: string; effectiveOn: Date; rate: Prisma.Decimal;
  source: string; revision: number; supersedesId: string | null; recordedAt: Date;
}): FinanceExchangeRate => FinanceExchangeRateSchema.parse({
  id: row.id, from: row.fromCurrency, to: row.toCurrency, date: dayString(row.effectiveOn),
  rate: row.rate.toFixed(), source: row.source, revision: row.revision,
  supersedesId: row.supersedesId, recordedAt: row.recordedAt.toISOString(),
})

const rateKey = (from: FinanceCurrency, to: FinanceCurrency, date: string) => from + ':' + to + ':' + date

export function financeRateBook(rates: Iterable<FinanceExchangeRate>) {
  const exact = new Map<string, FinanceExchangeRate>()
  for (const rate of rates) {
    const key = rateKey(rate.from, rate.to, rate.date)
    if ((exact.get(key)?.revision ?? 0) < rate.revision) exact.set(key, rate)
  }
  return { convert(money: FinanceMoney, to: FinanceCurrency, date: string): FinanceConversion {
    if (money.currency === to) return { status: 'same_currency', money: normalizeFinanceMoney(money) }
    const rate = exact.get(rateKey(money.currency, to, date))
    if (!rate) return { status: 'missing_rate' }
    const source = financeMoneyToMinorUnits(money)
    const scale = rate.rate.split('.')[1]?.length ?? 0
    const numerator = (source < 0n ? -source : source) * decimalUnits(rate.rate, scale)
      * 10n ** BigInt(getFinanceCurrencyPrecision(to))
    const denominator = 10n ** BigInt(scale + getFinanceCurrencyPrecision(money.currency))
    const rounded = roundHalfUp(numerator, denominator)
    try {
      return { status: 'converted', money: financeMoneyFromMinorUnits(to, source < 0n ? -rounded : rounded), rate }
    } catch (error) {
      if (error instanceof FinanceMoneyError && error.code === 'amount_out_of_range') return { status: 'out_of_range' }
      throw error
    }
  } }
}
export type FinanceRateBook = ReturnType<typeof financeRateBook>

export async function loadFinanceRateBook(tx: Prisma.TransactionClient, bookId: string,
  since: string, until: string, earlierDates: Date[] = []): Promise<FinanceRateBook> {
  const period = { effectiveOn: { gte: cashDate(since), lte: cashDate(until) } }
  const rows = await tx.financeExchangeRate.findMany({ where: { bookId,
    ...(earlierDates.length ? { OR: [period, { effectiveOn: { in: earlierDates } }] } : period),
    supersededBy: { none: {} } } })
  return financeRateBook(rows.map(exchangeRateRecord))
}
