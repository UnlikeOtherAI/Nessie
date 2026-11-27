import type { PrismaClient } from '@prisma/client'
import { FinanceCashStatementReviewSchema, type FinanceCashStatementInput } from '@nessie/schemas/finance-cash'
import { inspectBankSource } from './bank-import.js'
import { FinanceCashError } from './values.js'

type Scope = { organizationId: string; teamId: string }

/** Parse a bank file against the selected team's account without importing anything. */
export const reviewBankStatement = (db: PrismaClient, scope: Scope, input: FinanceCashStatementInput) =>
  db.$transaction(async tx => {
    const book = await tx.financeCashBook.findUnique({
      where: { organizationId_teamId: scope }, select: { id: true },
    })
    if (!book) throw new FinanceCashError('not_found')
    const { review } = await inspectBankSource(tx, book.id, input)
    return FinanceCashStatementReviewSchema.parse({ ...scope, ...review })
  }, { isolationLevel: 'RepeatableRead' })

/** The imported bank file of one of the selected team's statements, as it was saved. */
export const readBankStatementOriginal = async (db: PrismaClient, scope: Scope, statementId: string) => {
  const result = await db.financeCashStatement.findFirst({ where: { id: statementId, account: { book: scope } },
    select: { filename: true, original: true } })
  if (!result?.filename) throw new FinanceCashError('not_found')
  return { filename: result.filename, original: result.original }
}
