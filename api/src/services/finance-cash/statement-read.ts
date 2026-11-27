import type { PrismaClient } from '@prisma/client'
import { collectStream, type FileService } from '@nessie/runtime'
import { FinanceCashStatementReviewSchema, type FinanceCashStatementInput } from '@nessie/schemas/finance-cash'
import { inspectBankSource } from './bank-import.js'
import { bankOriginalFilename, bankStatementContentHash } from './bank-original.js'
import { dayString, FinanceCashError } from './values.js'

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
export const readBankStatementOriginal = async (db: PrismaClient, scope: Scope, statementId: string,
  files?: FileService | null) => {
  const row = await db.financeCashStatement.findFirst({ where: { id: statementId, account: { book: scope } },
    select: { filename: true, original: true, originalAttachmentId: true, contentHash: true, endOn: true,
      events: { where: { action: 'corrected' }, select: { previousEndOn: true }, orderBy: { sequence: 'asc' }, take: 1 },
    } })
  if (!row) throw new FinanceCashError('not_found')
  const stored = row.originalAttachmentId
    ? await files?.openStream(row.originalAttachmentId, scope.organizationId) : null
  const original = stored ? await collectStream(stored.stream) : row.original
  if (!original) throw new Error('Bank statement original is missing from storage')
  // Quiet periods include the original cutoff in their identity, even after a correction.
  const originalEnd = dayString(row.events[0]?.previousEndOn ?? row.endOn)
  if (bankStatementContentHash(original) !== row.contentHash
    && bankStatementContentHash(original, originalEnd) !== row.contentHash)
    throw new Error('Bank statement original checksum mismatch')
  return { filename: row.filename ?? bankOriginalFilename, original }
}
