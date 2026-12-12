import { Prisma } from '@prisma/client'
import { FinanceCashError } from './values.js'

type Db = Prisma.TransactionClient
export async function latestClosedCashPeriod(db: Db, bookId: string, accountId: string) {
  return (await db.financeCashStatement.findFirst({
    where: { bookId, accountId, closed: true }, orderBy: { endOn: 'desc' }, select: { endOn: true },
  }))?.endOn ?? null
}

export async function assertCashPeriodOpen(db: Db, bookId: string, accountId: string, bookedOn: Date) {
  const closedUntil = await latestClosedCashPeriod(db, bookId, accountId)
  if (closedUntil && bookedOn <= closedUntil) throw new FinanceCashError('closed_period')
}

export async function readCashStatementPosition(
  db: Db, bookId: string, accountId: string, endOn: Date, closing: Prisma.Decimal,
) {
  // Compute the aggregate and difference in PostgreSQL numeric so the values retain all minor units.
  const [position] = await db.$queryRaw<{
    recorded: Prisma.Decimal; difference: Prisma.Decimal; unmatched: number; unmatchedEntries: number
  }[]>`
    SELECT ledger.recorded, ledger.recorded - ${closing} AS difference, ledger."unmatchedEntries",
      (SELECT count(*)::int FROM finance_cash_statement_lines line
       WHERE line.book_id = account.book_id AND line.account_id = account.id AND line.booked_on <= ${endOn}::date
       AND (NOT EXISTS (SELECT 1 FROM finance_cash_entries entry
           WHERE entry.account_id = line.account_id AND entry.matched_line_id = line.id)
         OR EXISTS (SELECT 1 FROM finance_cash_entries entry
           WHERE entry.account_id = line.account_id AND entry.matched_line_id = line.id
             AND entry.booked_on > ${endOn}::date))) AS unmatched
    FROM finance_cash_accounts account CROSS JOIN LATERAL (
      SELECT account.opening + COALESCE(sum(entry.amount), 0) AS recorded,
        count(*) FILTER (WHERE (line.id IS NULL OR line.booked_on > ${endOn}::date)
          AND NOT (line.id IS NULL AND EXISTS (
            SELECT 1 FROM finance_cash_entries correction
            WHERE correction.book_id = entry.book_id AND correction.account_id = entry.account_id
              AND (correction.id = entry.reverses_id OR correction.reverses_id = entry.id)
              AND correction.booked_on <= ${endOn}::date AND correction.matched_line_id IS NULL
          )))::int AS "unmatchedEntries"
      FROM finance_cash_entries entry LEFT JOIN finance_cash_statement_lines line
        ON line.account_id = entry.account_id AND line.id = entry.matched_line_id
      WHERE entry.book_id = account.book_id AND entry.account_id = account.id AND entry.booked_on <= ${endOn}::date
    ) ledger
    WHERE account.book_id = ${bookId}::uuid AND account.id = ${accountId}::uuid`
  if (!position) throw new FinanceCashError('not_found')
  return position
}
