import type { Prisma } from '@prisma/client'
import { FINANCE_BANK_MATCH_HISTORY_PAGE_SIZE, FinanceCashBankMatchEntriesSchema,
  type FinanceCashBankMatchHistory } from '@nessie/schemas/finance-cash'
import { cashAmount, cashCurrency, dayString, FinanceCashError } from './values.js'

type Db = Prisma.TransactionClient

/** Use the same book transaction as the reconciliation link and its operation receipt. */
export async function appendBankMatchHistory(tx: Db, input: {
  bookId: string
  lineId: string
  actorId: string
  key: string
  previousEntryIds: readonly string[]
  entryIds: readonly string[]
}) {
  const { bookId, lineId, actorId, key, previousEntryIds, entryIds } = input
  const previousIds = [...previousEntryIds].sort()
  const nextIds = [...entryIds].sort()
  if (previousIds.length === nextIds.length && previousIds.every((id, index) => id === nextIds[index])) return

  const ids = [...new Set([...previousIds, ...nextIds])]
  const postings = await tx.financeCashEntry.findMany({
    where: { bookId, id: { in: ids } },
    select: { id: true, description: true, bookedOn: true, amount: true, account: { select: { currency: true } } },
  })
  if (postings.length !== ids.length) throw new FinanceCashError('conflict')
  const byId = new Map(postings.map(posting => {
    const currency = cashCurrency(posting.account.currency)
    return [posting.id, { id: posting.id, description: posting.description, date: dayString(posting.bookedOn),
      amount: cashAmount(currency, posting.amount), currency }]
  }))
  const snapshot = (selectedIds: readonly string[]) =>
    FinanceCashBankMatchEntriesSchema.parse(selectedIds.map(id => byId.get(id)))
  await tx.financeCashBankMatchEvent.create({ data: {
    lineId, key, actorId, previousEntries: snapshot(previousIds), entries: snapshot(nextIds),
  } })
}

export async function readBankMatchHistory(tx: Db, lineId: string, page: number): Promise<FinanceCashBankMatchHistory> {
  const where = { lineId }
  const size = FINANCE_BANK_MATCH_HISTORY_PAGE_SIZE
  const [events, total] = await Promise.all([
    tx.financeCashBankMatchEvent.findMany({
      where, skip: (page - 1) * size, take: size, orderBy: { id: 'desc' },
      select: { key: true, actorId: true, recordedAt: true, previousEntries: true, entries: true },
    }),
    tx.financeCashBankMatchEvent.count({ where }),
  ])
  return { total, rows: events.map(({ key, actorId, recordedAt, previousEntries, entries }) => ({
    key, actorId, at: recordedAt.toISOString(),
    previousEntries: FinanceCashBankMatchEntriesSchema.parse(previousEntries),
    entries: FinanceCashBankMatchEntriesSchema.parse(entries),
  })) }
}
