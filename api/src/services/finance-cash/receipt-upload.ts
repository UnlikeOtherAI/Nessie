import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import type { Prisma, PrismaClient } from '@prisma/client'
import { attributionFromActorContext, FileTooLargeError, QuotaExceededError, type FileService } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { FinanceCashCommand } from '@nessie/schemas/finance-cash'
import type { PreparedFinanceNativeAccess } from '../finance-native-access.js'
import type { FinanceEntityRef } from '../finance-entities/scope.js'
import { cashCommandHash, closeCashCommand, openCashCommand } from './command-book.js'
import { receiptDetails } from './receipts.js'
import { FinanceCashError, receiptBytes } from './values.js'

export type CashReceiptUpload = Extract<FinanceCashCommand, { action: 'receipt' }>
type Details = Awaited<ReturnType<typeof receiptDetails>>
const WRITE_TIMEOUT_MS = 30_000
class AlreadyKept extends Error {}

/**
 * The receipt this file already is. Identical uploads are retriable under a new
 * key; different facts are refused, so an upload can never overwrite saved ones.
 */
async function keptReceipt(tx: Prisma.TransactionClient, bookId: string, originalSha256: string,
  details: Details, actorId: string) {
  const kept = await tx.financeCashReceipt.findFirst({ where: { bookId, originalSha256, voidedAt: null },
    orderBy: { id: 'asc' }, select: { id: true, label: true, currency: true, amount: true, issuedOn: true,
      supplierId: true, receiptNumber: true, merchant: true, vatAmount: true,
      changes: { where: { revision: 1, kind: 'saved' }, select: { actorId: true }, take: 1 } } })
  if (!kept) return null
  if (kept.changes[0]?.actorId !== actorId) throw new FinanceCashError('duplicate_receipt')
  if (kept.label === details.label && kept.currency === details.currency && kept.amount.equals(details.amount)
    && kept.issuedOn.getTime() === details.issuedOn.getTime() && kept.supplierId === details.supplierId
    && kept.receiptNumber === details.receiptNumber && kept.merchant === details.merchant
    && (details.vatAmount === null ? kept.vatAmount === null : kept.vatAmount?.equals(details.vatAmount)))
    return kept.id
  throw new FinanceCashError('duplicate_receipt', kept.id)
}

/** An uploaded file and an accepted employee submission both become the same unposted receipt. */
export async function keepReceiptOriginal(tx: Prisma.TransactionClient, bookId: string, details: Details,
  original: { filename: string; mime: string; originalSha256: string;
    originalAttachmentId: string; storedSha256: string },
  actorId: string) {
  const receipt = await tx.financeCashReceipt.create({ data: { bookId, ...details, ...original,
    changes: { create: { kind: 'saved', revision: 1, actorId } } }, select: { id: true } })
  return receipt.id
}

/**
 * Save an uploaded original through FileService, so it counts against the storage
 * quota and joins the usage ledger. The receipt, its history and the retry key
 * commit with the stored file, or none of them do.
 */
export async function uploadCashReceipt(db: PrismaClient, files: FileService, actor: AuthorizedActionContext,
  key: string, command: CashReceiptUpload, accesses: readonly PreparedFinanceNativeAccess[],
  entityRef?: FinanceEntityRef) {
  const { organizationId, teamId, sponsorUserId } = accesses[0]!
  const inputHash = cashCommandHash(command)
  const original = receiptBytes(command)
  const originalSha256 = createHash('sha256').update(original).digest('hex')
  const find = async (tx: Prisma.TransactionClient) => {
    const book = await openCashCommand(tx, accesses, key, inputHash, entityRef)
    if (book.replayed) return { book, receiptId: book.replayed, details: null }
    const details = await receiptDetails(tx, book.bookId, command)
    return { book, receiptId: await keptReceipt(tx, book.bookId, originalSha256, details, sponsorUserId), details }
  }
  /** Answer from what is already saved, without storing the bytes again. */
  const saved = () => db.$transaction(async tx => {
    const { book, receiptId } = await find(tx)
    if (receiptId) await closeCashCommand(tx, accesses, book, key, inputHash, receiptId, 'receipt')
    return receiptId
  }, { timeout: WRITE_TIMEOUT_MS })
  const earlier = await saved()
  if (earlier) return { key, resultId: earlier }
  let resultId = ''
  try {
    await files.store({ organizationId, uploaderId: null, scope: { teamId },
      attribution: { ...attributionFromActorContext(actor), teamId, userId: sponsorUserId },
      filename: command.filename, mime: command.mime, body: Readable.from([original]), computeDigest: true,
      admissionTimeoutMs: WRITE_TIMEOUT_MS,
      onStored: async (tx, attachment, written) => {
        const writer = tx as Prisma.TransactionClient
        const { book, receiptId, details } = await find(writer)
        // Saved by another request while the bytes were written: these are discarded.
        if (receiptId || !details) throw new AlreadyKept()
        resultId = await keepReceiptOriginal(writer, book.bookId, details, { originalAttachmentId: attachment.id,
          storedSha256: written.contentDigest!, originalSha256,
            filename: command.filename, mime: command.mime }, sponsorUserId)
        await closeCashCommand(writer, accesses, book, key, inputHash, resultId, 'receipt')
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
}
