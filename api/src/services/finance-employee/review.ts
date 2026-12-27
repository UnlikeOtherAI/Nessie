import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { EmployeeReceiptFactsSchema } from '@nessie/schemas/finance-cash'
import { closeCashCommand, openCashCommand, prepareCashActions } from '../finance-cash/command-book.js'
import { cashOriginalSha256 } from '../finance-cash/original.js'
import { keepReceiptOriginal } from '../finance-cash/receipt-upload.js'
import { receiptDetails } from '../finance-cash/receipts.js'
import { FinanceCashError } from '../finance-cash/values.js'

export async function reviewEmployeeReceipt(db: PrismaClient, actor: AuthorizedActionContext, id: string,
  decision: { revision: number; reason?: string }, entityKey?: string) {
  const accesses = await prepareCashActions(db, actor, ['view', 'edit'])
  const actorId = actor.actor.actorId
  return db.$transaction(async tx => {
    // Stable per submitted revision; the cash book lock and both policy fences cover the decision and its evidence.
    const key = id
    const inputHash = cashOriginalSha256(Buffer.from(JSON.stringify(['employee-receipt', id, decision.revision])))
    const { organizationId, teamId } = accesses[0]!
    // The receipt is decided in the book it was sent to, whichever business is the default today and even
    // after its own was archived: the employee is still owed an answer. A named business must be that one.
    const sent = await tx.financeEmployeeReceipt.findFirst({
      where: { id, book: { organizationId, teamId, entityKey } }, select: { bookId: true } })
    if (!sent) throw new FinanceCashError('not_found')
    const book = await openCashCommand(tx, accesses, key, inputHash, { bookId: sent.bookId })
    const row = await tx.financeEmployeeReceipt.findFirst({ where: { id, bookId: book.bookId } })
    if (!row) throw new FinanceCashError('not_found')
    if (book.replayed && !decision.reason && book.replayed === row.receiptId) return { id, receiptId: row.receiptId }
    if (row.state === 'returned' && row.revision === decision.revision + 1 && row.reason === decision.reason &&
        row.reviewerId === actorId) return { id, receiptId: null }
    if (row.state !== 'sent' || row.revision !== decision.revision) throw new FinanceCashError('conflict')
    let receiptId: string | null = null
    if (!decision.reason) {
      const duplicate = await tx.financeCashReceipt.findFirst({ where: { bookId: book.bookId,
        originalSha256: row.originalSha256, voidedAt: null }, select: { id: true } })
      if (duplicate) throw new FinanceCashError('duplicate_receipt')
      const facts = EmployeeReceiptFactsSchema.parse(row.facts)
      const details = await receiptDetails(tx, book.bookId, { action: 'editReceipt', receiptId: id,
        expectedRevision: 1, ...facts, supplierId: null })
      receiptId = await keepReceiptOriginal(tx, book.bookId, details, { filename: row.filename, mime: row.mime,
        originalSha256: row.originalSha256, storedSha256: row.storedSha256,
        originalAttachmentId: row.originalAttachmentId }, actorId)
      await closeCashCommand(tx, accesses, book, key, inputHash, receiptId, 'receipt')
    }
    await tx.financeEmployeeReceipt.update({ where: { id }, data: { revision: { increment: 1 }, reviewedAt: new Date(),
      reviewerId: actorId, state: decision.reason ? 'returned' : 'accepted', reason: decision.reason ?? null, receiptId } })
    for (const access of accesses) await access.consume(tx)
    return { id, receiptId }
  })
}
