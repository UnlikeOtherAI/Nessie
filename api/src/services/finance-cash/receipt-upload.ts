import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import type { Prisma, PrismaClient } from '@prisma/client'
import { attributionFromActorContext, FileTooLargeError, QuotaExceededError, type FileService } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { FinanceCashCommand } from '@nessie/schemas/finance-cash'
import { prepareFinanceNativeAccess } from '../finance-native-access.js'
import { cashCommandHash, closeCashCommand, openCashCommand } from './command-book.js'
import { receiptDetails } from './receipts.js'
import { FinanceCashError, receiptBytes } from './values.js'

export type CashReceiptUpload = Extract<FinanceCashCommand, { action: 'receipt' }>
type Details = Awaited<ReturnType<typeof receiptDetails>>
class AlreadyKept extends Error {}

/**
 * The receipt this file already is. Identical uploads are retriable under a new
 * key; different facts are refused, so an upload can never overwrite saved ones.
 */
async function keptReceipt(tx: Prisma.TransactionClient, bookId: string, originalSha256: string, details: Details) {
  const kept = await tx.financeCashReceipt.findFirst({ where: { bookId, originalSha256, voidedAt: null },
    orderBy: { id: 'asc' }, select: { id: true, label: true, currency: true, amount: true, issuedOn: true,
      supplierId: true, receiptNumber: true } })
  if (!kept) return null
  if (kept.label === details.label && kept.currency === details.currency && kept.amount.equals(details.amount)
    && kept.issuedOn.getTime() === details.issuedOn.getTime() && kept.supplierId === details.supplierId
    && kept.receiptNumber === details.receiptNumber) return kept.id
  throw new FinanceCashError('duplicate_receipt', kept.id)
}

/**
 * Save an uploaded original through FileService, so it counts against the storage
 * quota and joins the usage ledger. The receipt, its history and the retry key
 * commit with the stored file, or none of them do.
 */
export async function uploadCashReceipt(db: PrismaClient, files: FileService, actor: AuthorizedActionContext,
  key: string, command: CashReceiptUpload) {
  const access = await prepareFinanceNativeAccess(db, actor, { resourceType: 'finance_cash', action: 'create' })
  const { organizationId, teamId, sponsorUserId } = access
  const inputHash = cashCommandHash(command)
  try {
    const original = receiptBytes(command)
    const originalSha256 = createHash('sha256').update(original).digest('hex')
    const find = async (tx: Prisma.TransactionClient) => {
      const book = await openCashCommand(tx, access, key, inputHash)
      if (book.replayed) return { book, receiptId: book.replayed, details: null }
      const details = await receiptDetails(tx, book.bookId, command)
      return { book, receiptId: await keptReceipt(tx, book.bookId, originalSha256, details), details }
    }
    /** Answer from what is already saved, without storing the bytes again. */
    const saved = () => db.$transaction(async tx => {
      const { book, receiptId } = await find(tx)
      if (receiptId) await closeCashCommand(tx, access, book, key, inputHash, receiptId)
      return receiptId
    }, { timeout: 30000 })
    const earlier = await saved()
    if (earlier) return { key, resultId: earlier }
    let resultId = ''
    try {
      await files.store({ organizationId, uploaderId: null, scope: { teamId },
        attribution: { ...attributionFromActorContext(actor), teamId, userId: sponsorUserId },
        filename: command.filename, mime: command.mime, body: Readable.from([original]), computeDigest: true,
        onStored: async (tx, attachment, written) => {
          const writer = tx as Prisma.TransactionClient
          const { book, receiptId, details } = await find(writer)
          // Saved by another request while the bytes were written: these are discarded.
          if (receiptId || !details) throw new AlreadyKept()
          resultId = (await writer.financeCashReceipt.create({ data: { bookId: book.bookId, ...details,
            attachmentId: attachment.id, storedSha256: written.contentDigest!, originalSha256,
            filename: command.filename, mime: command.mime, changes: { create: { kind: 'saved', revision: 1 } } },
          select: { id: true } })).id
          await closeCashCommand(writer, access, book, key, inputHash, resultId)
        } })
    } catch (error) {
      if (error instanceof AlreadyKept) {
        const raced = await saved()
        if (raced) return { key, resultId: raced }
      }
      if (error instanceof QuotaExceededError) throw new FinanceCashError('storage_quota')
      if (error instanceof FileTooLargeError) throw new FinanceCashError('receipt_file')
      throw error
    }
    return { key, resultId }
  } finally { await access.recheckDelivery(db) }
}
