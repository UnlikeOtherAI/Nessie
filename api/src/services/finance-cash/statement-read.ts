import type { PrismaClient } from '@prisma/client'
import type { FileService } from '@nessie/runtime'
import { FinanceCashStatementReviewSchema, type FinanceCashStatementInput } from '@nessie/schemas/finance-cash'
import { inspectBankSource } from './bank-import.js'
import { bankOriginalFilename, bankStatementContentHash } from './bank-original.js'
import { readCashOriginal } from './original.js'
import { dayString, FinanceCashError } from './values.js'
import {
  financeBookKeyWhere,
  resolveFinanceEntityKey,
  type FinanceTenantScope,
} from '../finance-entities/scope.js'

type Scope = FinanceTenantScope

/** Parse a bank file against the selected team's account without importing anything. */
export const reviewBankStatement = (db: PrismaClient, scope: Scope, input: FinanceCashStatementInput) =>
  db.$transaction(async tx => {
    const resolved = await resolveFinanceEntityKey(tx, scope, scope.entityId ?? scope.entityKey)
    const book = await tx.financeCashBook.findUnique({
      where: financeBookKeyWhere({
        organizationId: scope.organizationId, teamId: scope.teamId, entityKey: resolved.entityKey,
      }),
      select: { id: true },
    })
    if (!book) throw new FinanceCashError('not_found')
    const { review } = await inspectBankSource(tx, book.id, input)
    return FinanceCashStatementReviewSchema.parse({
      organizationId: scope.organizationId, teamId: scope.teamId, ...review,
    })
  }, { isolationLevel: 'RepeatableRead' })

/** The imported bank file of one of the selected team's statements, as it was saved. */
export const readBankStatementOriginal = async (db: PrismaClient, scope: Scope, statementId: string,
  files?: FileService | null) => {
  const resolved = await resolveFinanceEntityKey(db, scope, scope.entityId ?? scope.entityKey)
  const bookScope = { organizationId: scope.organizationId, teamId: scope.teamId, entityKey: resolved.entityKey }
  const row = await db.financeCashStatement.findFirst({ where: { id: statementId, account: { book: bookScope } },
    select: { filename: true, original: true, originalAttachmentId: true, contentHash: true, endOn: true,
      events: { where: { action: 'corrected' }, select: { previousEndOn: true }, orderBy: { sequence: 'asc' }, take: 1 },
    } })
  if (!row) throw new FinanceCashError('not_found')
  // Quiet periods include the original cutoff in their identity, even after a correction.
  const originalEnd = dayString(row.events[0]?.previousEndOn ?? row.endOn)
  const original = await readCashOriginal(files, scope.organizationId, row, row.contentHash,
    bytes => bankStatementContentHash(bytes, originalEnd))
  return { filename: row.filename ?? bankOriginalFilename, contentHash: row.contentHash, original }
}
