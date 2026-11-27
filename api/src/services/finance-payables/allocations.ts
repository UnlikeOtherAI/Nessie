import type { FinanceCashAccount, Prisma } from '@prisma/client'
import { amountWithCurrency, dayString, FinanceCashError } from '../finance-cash/values.js'

type Bill = { bookId: string; supplierId: string; currency: string; issuedOn: Date }
export const payableDebitContext = {
  account: true,
  payableAllocationHistory: {
    where: { allocationReversal: { isNot: null } },
    select: { allocationReversal: { select: { recordedOn: true } } },
  },
} as const

type HistoricalDebit = {
  bookedOn: Date;
  payableAllocationHistory: { allocationReversal: { recordedOn: Date } | null }[];
}

// A moved allocation takes effect no earlier than its previous detachment.
function allocationDate(entry: HistoricalDebit) {
  return entry.payableAllocationHistory.reduce((latest, { allocationReversal }) => {
    const detachedOn = allocationReversal?.recordedOn
    return detachedOn && detachedOn > latest ? detachedOn : latest
  }, entry.bookedOn)
}

export const eligiblePayableDebit = (bill: Bill) => ({
  bookId: bill.bookId, supplierId: bill.supplierId, bookedOn: { gte: bill.issuedOn },
  amount: { lt: 0 }, account: { currency: bill.currency },
  reversesId: null, reversedBy: { is: null }, transferKey: null, transferFeeForId: null,
  payableAdjustment: { is: null }, payableAllocation: { is: null },
}) satisfies Prisma.FinanceCashEntryWhereInput

export async function choosePayableDebit(tx: Prisma.TransactionClient, bill: Bill,
  entryId: string, accountId: string, date: Date, amount: Prisma.Decimal) {
  const entry = await tx.financeCashEntry.findFirst({ where: {
    ...eligiblePayableDebit(bill), id: entryId, accountId,
    bookedOn: { gte: bill.issuedOn, lte: date }, amount: amount.negated(),
  }, include: payableDebitContext })
  if (!entry || allocationDate(entry).getTime() !== date.getTime()) throw new FinanceCashError('conflict')
  return entry
}

export const payableDebitFacts = (entry: HistoricalDebit & {
  id: string; account: Pick<FinanceCashAccount, 'id' | 'name' | 'currency'>;
  description: string; amount: Prisma.Decimal;
}) => ({
  id: entry.id, accountId: entry.account.id, accountName: entry.account.name,
  date: dayString(allocationDate(entry)), bookedOn: dayString(entry.bookedOn), description: entry.description,
  money: amountWithCurrency(entry.account.currency, entry.amount.negated()),
})
