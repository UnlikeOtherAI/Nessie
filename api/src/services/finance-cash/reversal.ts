import type { Prisma } from '@prisma/client'
import { assertCashPeriodOpen } from './bank-period.js'
import { cashDate, FinanceCashError } from './values.js'

type Reversal = { entryId: string; date: string; description: string }
const links = { account: { select: { currency: true, name: true } }, payableAdjustment: { select: { id: true } },
  payableAllocation: { select: { adjustmentId: true } },
  matchedLine: { select: { id: true } }, reversedBy: { select: { id: true } } } as const

export async function planCashEntryReversal(tx: Prisma.TransactionClient, bookId: string, input: Reversal,
  { allowReceipt = true, allowPayable = false }: { allowReceipt?: boolean; allowPayable?: boolean } = {},
) {
  const original = await tx.financeCashEntry.findFirst({ where: { bookId, id: input.entryId }, include: links })
  if (!original) throw new FinanceCashError('not_found')
  if (original.reversesId || original.reversedBy) throw new FinanceCashError('reversed_entry')
  if (original.payableAllocation) throw new FinanceCashError('conflict')
  if (original.payableAdjustment && !allowPayable) throw new FinanceCashError('conflict')
  if (original.receiptId && !allowReceipt) throw new FinanceCashError('conflict')

  const first = original.transferFeeForId ? await tx.financeCashEntry.findFirst({
    where: { bookId, id: original.transferFeeForId }, include: links,
  }) : original
  if (!first || (original.transferFeeForId && !first.transferKey)) throw new FinanceCashError('conflict')
  const others = first.transferKey ? await tx.financeCashEntry.findMany({
    where: { bookId, transferKey: first.transferKey, id: { not: first.id } }, include: links, take: 2,
  }) : []
  const [counterpart] = others
  if (first.transferKey && (others.length !== 1 || !counterpart || counterpart.accountId === first.accountId
    || (first.account.currency === counterpart.account.currency && !first.amount.equals(counterpart.amount.negated()))
    || first.amount.isNegative() === counterpart.amount.isNegative()
    || first.bookedOn.getTime() !== counterpart.bookedOn.getTime())) throw new FinanceCashError('conflict')
  const source = first.transferKey && !first.amount.isNegative() ? counterpart! : first
  const fee = first.transferKey ? await tx.financeCashEntry.findUnique({
    where: { bookId_transferFeeForId: { bookId, transferFeeForId: source.id } }, include: links,
  }) : null
  if (fee && (fee.accountId !== source.accountId || !fee.amount.isNegative()
    || fee.bookedOn.getTime() !== source.bookedOn.getTime())) throw new FinanceCashError('conflict')
  const legs = [first, ...others, ...(fee ? [fee] : [])]
  if (legs.some(leg => leg.reversesId || leg.reversedBy)) throw new FinanceCashError('reversed_entry')
  if (legs.some(leg => leg.matchedLine)) throw new FinanceCashError('matched_entry')
  const bookedOn = cashDate(input.date)
  if (legs.some(leg => bookedOn < leg.bookedOn)) throw new FinanceCashError('invalid')

  for (const leg of legs) await assertCashPeriodOpen(tx, bookId, leg.accountId, bookedOn)
  return { original, source, fee, legs, bookedOn }
}

/** Call within a cash book write transaction. All legs share the correction date and mutation key. */
export async function reverseCashEntry(tx: Prisma.TransactionClient, bookId: string,
  input: Reversal, key: string, options?: { allowReceipt?: boolean; allowPayable?: boolean },
) {
  const { original, source, fee, legs, bookedOn } = await planCashEntryReversal(tx, bookId, input, options)
  const resultIds = new Map<string, string>()
  for (const leg of legs) {
    const reversed = await tx.financeCashEntry.create({ data: {
      bookId, accountId: leg.accountId, bookedOn, description: input.description,
      ...(options?.allowPayable && { supplierId: leg.supplierId }),
      amount: leg.amount.negated(), reversesId: leg.id, transferKey: leg.transferKey && key,
      transferFeeForId: fee?.id === leg.id ? resultIds.get(source.id) : undefined,
    }, select: { id: true } })
    resultIds.set(leg.id, reversed.id)
  }
  return resultIds.get(original.id)!
}
