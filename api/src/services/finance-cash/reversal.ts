import type { Prisma } from '@prisma/client'
import { assertCashPeriodOpen } from './bank-period.js'
import { cashDate, FinanceCashError } from './values.js'

type Reversal = { entryId: string; date: string; description: string }
const links = {
  matchedLine: { select: { id: true } }, reversedBy: { select: { id: true } },
  payableAdjustment: { select: { id: true } },
} as const

/** Call within a cash book write transaction. All legs share the correction date and mutation key. */
export async function reverseCashEntry(tx: Prisma.TransactionClient, bookId: string,
  input: Reversal, key: string,
  { allowReceipt = true, allowPayable = false }: { allowReceipt?: boolean; allowPayable?: boolean } = {},
) {
  const original = await tx.financeCashEntry.findFirst({ where: { bookId, id: input.entryId }, include: links })
  if (!original) throw new FinanceCashError('not_found')
  if (original.reversesId || original.reversedBy) throw new FinanceCashError('reversed_entry')
  if (original.payableAdjustment && !allowPayable) throw new FinanceCashError('conflict')
  if (original.receiptId && !allowReceipt) throw new FinanceCashError('conflict')

  const other = original.transferKey ? await tx.financeCashEntry.findMany({
    where: { bookId, transferKey: original.transferKey, id: { not: original.id } }, include: links, take: 2,
  }) : []
  const [counterpart] = other
  if (original.transferKey && (other.length !== 1 || !counterpart || counterpart.accountId === original.accountId
    || !counterpart.amount.equals(original.amount.negated()))) throw new FinanceCashError('conflict')
  const legs = [original, ...other]
  if (legs.some(leg => leg.reversesId || leg.reversedBy)) throw new FinanceCashError('reversed_entry')
  if (legs.some(leg => leg.matchedLine)) throw new FinanceCashError('matched_entry')
  const bookedOn = cashDate(input.date)
  if (legs.some(leg => bookedOn < leg.bookedOn)) throw new FinanceCashError('invalid')

  for (const leg of legs) await assertCashPeriodOpen(tx, bookId, leg.accountId, bookedOn)

  const undo = (leg: typeof original) => tx.financeCashEntry.create({ data: {
    bookId, accountId: leg.accountId, bookedOn, description: input.description,
    ...(allowPayable && { supplierId: leg.supplierId }),
    amount: leg.amount.negated(), reversesId: leg.id, transferKey: original.transferKey && key,
  }, select: { id: true } })
  const result = await undo(original)
  if (counterpart) await undo(counterpart)
  return result.id
}
