import { Prisma } from '@prisma/client'

// PostgreSQL numeric sums retain minor units across all records, including totals wider than a bill.
export const outstandingAt = (cutoff?: Date) => Prisma.sql`bill.amount - COALESCE((
  SELECT sum(CASE WHEN adjustment.kind IN ('reversal', 'credit_reversal')
    THEN -adjustment.amount ELSE adjustment.amount END)
  FROM finance_payable_adjustments adjustment WHERE adjustment.book_id = bill.book_id AND adjustment.bill_id = bill.id
  ${cutoff ? Prisma.sql`AND adjustment.recorded_on <= ${cutoff}::date` : Prisma.empty}
), 0)`
