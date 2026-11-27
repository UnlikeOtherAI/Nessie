import type { Prisma } from '@prisma/client'
import type { FinanceCashReportSource, FinanceReportPeriod } from '@nessie/schemas/finance-cash-reports'
import type { FinanceCurrency } from '@nessie/schemas/finance-money'
import { cashAmount, cashCurrency, cashDate, dayString, FinanceCashError } from '../finance-cash/values.js'
import { decimalUnits, getFinanceCurrencyPrecision } from '../finance-money/exact.js'
import { loadFinanceRateBook } from '../finance-reporting/exchange.js'

export const REPORT_PAGE_SIZE = 25
export const cashReportPeriodKey = ({ since, until, currency }: FinanceReportPeriod) =>
  [since, until, currency ?? ''].join(':')

const minor = (currency: FinanceCurrency, amount: string) => decimalUnits(amount, getFinanceCurrencyPrecision(currency))
function fixed(currency: FinanceCurrency, value: bigint) {
  const precision = getFinanceCurrencyPrecision(currency)
  const magnitude = (value < 0n ? -value : value).toString().padStart(precision + 1, '0')
  const unsigned = precision ? magnitude.slice(0, -precision) + '.' + magnitude.slice(-precision) : magnitude
  return value < 0n ? '-' + unsigned : unsigned
}
const byCurrency = <T>(values: Map<FinanceCurrency, T>) => [...values].sort(([a], [b]) => a.localeCompare(b))

export async function cashBalances(tx: Prisma.TransactionClient, bookId: string, date: string,
  boundary: 'through' | 'before' = 'through') {
  const day = cashDate(date)
  const cutoff = boundary === 'before' ? { lt: day } : { lte: day }
  const [accounts, amounts] = await Promise.all([
    tx.financeCashAccount.findMany({ where: { bookId, openedOn: cutoff },
      select: { id: true, name: true, openedOn: true, currency: true, opening: true },
      orderBy: [{ currency: 'asc' }, { name: 'asc' }, { id: 'asc' }] }),
    tx.financeCashEntry.groupBy({ by: ['accountId'], where: { bookId, bookedOn: cutoff }, _sum: { amount: true } }),
  ])
  const movements = new Map(amounts.map(row => [row.accountId, row._sum.amount]))
  const balanceMap = new Map<FinanceCurrency, bigint>()
  const accountBalances = accounts.map(account => {
    const currency = cashCurrency(account.currency)
    const opening = cashAmount(currency, account.opening)
    const movement = movements.get(account.id)
    const balance = minor(currency, opening) + (movement ? minor(currency, cashAmount(currency, movement)) : 0n)
    balanceMap.set(currency, (balanceMap.get(currency) ?? 0n) + balance)
    return { id: account.id, name: account.name, openedOn: dayString(account.openedOn),
      currency, opening, balance: fixed(currency, balance) }
  })
  return { accounts: accountBalances,
    balances: byCurrency(balanceMap).map(([currency, value]) => ({ currency, amount: fixed(currency, value) })) }
}

type Flow = { incoming: bigint; outgoing: bigint }
const emptyFlow = (): Flow => ({ incoming: 0n, outgoing: 0n })
function addFlow(total: Flow, flow: FinanceCashReportSource['flow'], amount: bigint) {
  if (flow === 'receipts') total.incoming += amount
  if (flow === 'payments') total.outgoing -= amount
}
const flowRow = (currency: FinanceCurrency, { incoming, outgoing }: Flow) =>
  ({ currency, incoming: fixed(currency, incoming), outgoing: fixed(currency, outgoing),
    net: fixed(currency, incoming - outgoing) })

const sourceSelect = {
  id: true, accountId: true, bookedOn: true, description: true, amount: true, receiptId: true,
  reversesId: true, transferKey: true, account: { select: { name: true, currency: true } },
  reverses: { select: { amount: true, transferKey: true, receiptId: true, bookedOn: true } },
} satisfies Prisma.FinanceCashEntrySelect

async function priorExchangeDates(tx: Prisma.TransactionClient, bookId: string, period: FinanceReportPeriod) {
  const rows = await tx.$queryRaw<Array<{ bookedOn: Date }>>`
    SELECT DISTINCT original.booked_on AS "bookedOn"
    FROM finance_cash_entries reversal
    JOIN finance_cash_entries original ON original.book_id = reversal.book_id AND original.id = reversal.reverses_id
    WHERE reversal.book_id = ${bookId}::uuid AND reversal.booked_on >= ${period.since}::date
      AND reversal.booked_on <= ${period.until}::date AND original.booked_on < ${period.since}::date
      AND original.transfer_key IS NULL
  `
  return rows.map(row => row.bookedOn)
}

export async function cashPeriodSources(tx: Prisma.TransactionClient, bookId: string, period: FinanceReportPeriod,
  filter?: { page: number; flow?: FinanceCashReportSource['flow']; sourceCurrency?: FinanceCurrency }) {
  const rates = period.currency ? await loadFinanceRateBook(tx, bookId, period.since, period.until,
    await priorExchangeDates(tx, bookId, period)) : undefined
  const native = new Map<FinanceCurrency, Flow>()
  const reporting = emptyFlow()
  const sources: FinanceCashReportSource[] = []
  let excludedMissingRate = 0
  let excludedOutOfRange = 0
  let total = 0
  const offset = filter ? (filter.page - 1) * REPORT_PAGE_SIZE : 0
  const batchSize = 500
  const exportEntryLimit = 10000
  let cursor: string | undefined
  for (;;) {
    const entries = await tx.financeCashEntry.findMany({
      where: { bookId, bookedOn: { gte: cashDate(period.since), lte: cashDate(period.until) } },
      select: sourceSelect, orderBy: [{ bookedOn: 'desc' }, { id: 'asc' }], take: batchSize,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    })
    for (const row of entries) {
      const currency = cashCurrency(row.account.currency)
      const amount = cashAmount(currency, row.amount)
      const date = dayString(row.bookedOn)
      const transferKey = row.transferKey ?? row.reverses?.transferKey ?? null
      const flow: FinanceCashReportSource['flow'] = transferKey ? 'transfers'
        : (row.reverses?.amount ?? row.amount).isPositive() ? 'receipts' : 'payments'
      // A correction cancels the original converted movement. Its own date still controls inclusion.
      const conversionDate = row.reverses ? dayString(row.reverses.bookedOn) : date
      const conversion = flow !== 'transfers' && period.currency
        ? rates?.convert({ currency, amount }, period.currency, conversionDate) : undefined
      let reportAmount: string | null = null
      let rate: FinanceCashReportSource['rate'] = null
      let exclusion: FinanceCashReportSource['exclusion'] = null
      if (flow !== 'transfers') {
        const totals = native.get(currency) ?? emptyFlow()
        addFlow(totals, flow, minor(currency, amount))
        native.set(currency, totals)
      }
      if (conversion?.status === 'same_currency' || conversion?.status === 'converted') {
        reportAmount = conversion.money.amount
        addFlow(reporting, flow, minor(conversion.money.currency, reportAmount))
        if (conversion.status === 'converted') rate = conversion.rate
      } else if (conversion) {
        exclusion = conversion.status
        if (exclusion === 'missing_rate') excludedMissingRate++
        else excludedOutOfRange++
      }
      if (filter?.flow && flow !== filter.flow || filter?.sourceCurrency && currency !== filter.sourceCurrency) continue
      if (total >= offset && (!filter || sources.length < REPORT_PAGE_SIZE)) sources.push({
        id: row.id, accountId: row.accountId, account: row.account.name, description: row.description, date,
        currency, amount, flow, reversesId: row.reversesId, receiptId: row.receiptId ?? row.reverses?.receiptId ?? null,
        transferKey, reportAmount, rate, exclusion,
      })
      total++
      if (!filter && total > exportEntryLimit) throw new FinanceCashError('invalid')
    }
    if (entries.length < batchSize) break
    cursor = entries.at(-1)?.id
  }
  return { sources, total, totals: byCurrency(native).map(([currency, value]) => flowRow(currency, value)),
    reporting: period.currency ? flowRow(period.currency, reporting) : null, excludedMissingRate, excludedOutOfRange }
}
