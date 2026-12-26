import { Readable } from 'node:stream'
import type { Prisma, PrismaClient } from '@prisma/client'
import { attributionFromActorContext, FileTooLargeError, type FileService } from '@nessie/runtime'
import { EmployeeReceiptFactsSchema, EmployeeReceiptPageSchema, type EmployeeReceiptSubmitSchema } from '@nessie/schemas/finance-cash'
import type { z } from 'zod'
import { lockFinanceCashBook } from '../finance-cash/command-book.js'
import { cashOriginalSha256, readCashOriginal } from '../finance-cash/original.js'
import { receiptDetails, receiptFileSha256 } from '../finance-cash/receipts.js'
import { FinanceCashError, receiptBytes } from '../finance-cash/values.js'
import type { EmployeeAccess } from './access.js'
import { financeBookKeyWhere, resolveFinanceBookScope } from '../finance-entities/scope.js'

type Db = PrismaClient | Prisma.TransactionClient
type Scope = EmployeeAccess['scope'] & { entityKey?: string }
type Submission = z.infer<typeof EmployeeReceiptSubmitSchema>
class AlreadySubmitted extends Error {}
export const receiptScope = (scope: Scope, subject?: string) => ({
  book: scope, ...(subject !== undefined && { uoaSubject: subject }),
})
const select = { id: true, revision: true, facts: true, filename: true, submittedAt: true, state: true, reason: true }

export async function listEmployeeReceipts(db: PrismaClient, scope: Scope, subject: string | undefined,
  page: number, id?: string, includeHistory = false) {
  const history = !!id && includeHistory
  const query = db.financeEmployeeReceipt.findMany({
    where: { ...receiptScope(scope, subject), ...(subject === undefined && !id && { state: 'sent' }), ...(id && { id }) },
    orderBy: [{ reason: { sort: 'asc', nulls: 'last' } }, { submittedAt: 'desc' }, { id: 'asc' }], skip: 25 * (page - 1), take: 26,
    select: { ...select, receiptId: subject === undefined,
      // Staff see whose books hold the receipt, so the review can name that business and act in it.
      book: subject === undefined ? { select: { entityId: true } } : false,
      returns: history ? { orderBy: { revision: 'desc' },
        select: { revision: true, facts: true, submittedAt: true, reason: true, reviewedAt: true } } : false },
  })
  // Prisma can fetch the related returns separately. Compare the current and previous facts at one snapshot.
  const rows = history ? (await db.$transaction([query], { isolationLevel: 'RepeatableRead' }))[0] : await query
  return EmployeeReceiptPageSchema.parse({ organizationId: scope.organizationId, teamId: scope.teamId,
    more: rows.length > 25,
    rows: rows.slice(0, 25).map(({ returns, book, ...row }) => ({ ...row, submittedAt: row.submittedAt.toISOString(),
      ...(book && { entityId: book.entityId }),
      ...(returns && { returns: returns.map(entry => ({ ...entry, submittedAt: entry.submittedAt.toISOString(),
        reviewedAt: entry.reviewedAt?.toISOString() ?? null })) }) })) })
}

export async function employeeOriginal(db: Db, files: FileService | null | undefined, scope: Scope,
  id: string, subject?: string) {
  const row = await db.financeEmployeeReceipt.findFirst({ where: { id, ...receiptScope(scope, subject) },
    select: { filename: true, mime: true, originalAttachmentId: true, storedSha256: true, originalSha256: true } })
  if (!row) throw new FinanceCashError('not_found')
  const original = await readCashOriginal(files, scope.organizationId, { ...row, original: null },
    receiptFileSha256(row))
  return { original, filename: row.filename, mime: row.mime }
}

export async function submitEmployeeReceipt(db: PrismaClient, files: FileService,
  access: EmployeeAccess, input: Submission) {
  const { key, facts, source } = input
  const bytes = receiptBytes(source)
  const originalSha256 = cashOriginalSha256(bytes)
  const requestHash = cashOriginalSha256(Buffer.from(
    JSON.stringify([facts, originalSha256, source.filename, source.mime])))
  const owner = receiptScope(access.scope, access.uoaSubject)
  const lookup = async (tx: Db) => {
    await access.check(tx)
    const fields = { requestKey: true, id: true, requestHash: true }
    const row = await tx.financeEmployeeReceipt.findFirst({ where: { ...owner, requestKey: key }, select: fields })
      ?? await tx.financeEmployeeReceipt.findFirst({ where: { ...owner, originalSha256 }, select: fields })
    if (row && row.requestHash !== requestHash)
      throw new FinanceCashError(row.requestKey === key ? 'conflict' : 'duplicate_receipt')
    return row?.id
  }
  const existing = await lookup(db)
  if (existing) return { id: existing }
  const { organizationId, teamId } = access.scope
  let id: string | undefined
  try {
    await files.store({ organizationId, uploaderId: null, scope: { teamId },
      filename: source.filename, mime: source.mime,
      attribution: { ...attributionFromActorContext(access.actor), teamId, userId: access.actor.actor.actorId },
      body: Readable.from([bytes]), computeDigest: true, admissionTimeoutMs: 30_000,
      onStored: async (client, attachment, written) => {
        const tx = client as Prisma.TransactionClient
        await lockFinanceCashBook(tx, access.scope)
        if (await lookup(tx)) throw new AlreadySubmitted()
        const target = await resolveFinanceBookScope(tx, access.scope)
        const book = await tx.financeCashBook.upsert({ where: financeBookKeyWhere(target),
          update: {}, create: target, select: { id: true } })
        await receiptDetails(tx, book.id, { ...source, ...facts, action: 'receipt', supplierId: null })
        const row = await tx.financeEmployeeReceipt.create({ data: { bookId: book.id, uoaSubject: access.uoaSubject,
          requestKey: key, requestHash, facts, originalSha256, storedSha256: written.contentDigest!,
          originalAttachmentId: attachment.id, filename: source.filename, mime: source.mime }, select: { id: true } })
        await access.check(tx)
        id = row.id
      } })
  } catch (error) {
    if (error instanceof FileTooLargeError) throw new FinanceCashError('receipt_file')
    if (!(error instanceof AlreadySubmitted)) throw error
    id = await lookup(db)
  }
  if (!id) throw new FinanceCashError('conflict')
  return { id }
}

export async function resendEmployeeReceipt(db: PrismaClient, access: EmployeeAccess, id: string, revision: number,
  input: Submission['facts']) {
  return db.$transaction(async tx => {
    await lockFinanceCashBook(tx, access.scope)
    await access.check(tx)
    const row = await tx.financeEmployeeReceipt.findFirst({
      where: { id, ...receiptScope(access.scope, access.uoaSubject) } })
    if (!row) throw new FinanceCashError('not_found')
    if (row.state !== 'returned' || row.revision !== revision) throw new FinanceCashError('conflict')
    const facts = EmployeeReceiptFactsSchema.parse(input)
    await receiptDetails(tx, row.bookId, { action: 'editReceipt', receiptId: id, expectedRevision: revision,
      ...facts, supplierId: null })
    await tx.financeEmployeeReceipt.update({ where: { id }, data: { facts, state: 'sent', reason: null,
      submittedAt: new Date(), revision: { increment: 1 } } })
    await access.check(tx)
    return { id }
  })
}
