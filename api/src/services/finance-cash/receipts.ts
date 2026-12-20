import { Prisma, type PrismaClient } from '@prisma/client'
import type { FileService } from '@nessie/runtime'
import {
  FINANCE_RECEIPT_HISTORY_PAGE_SIZE,
  FinanceCashReceiptDetailSchema,
  type FinanceCashCommand,
  type FinanceCashReceiptDetail,
  type FinanceCashReceiptSnapshot,
} from '@nessie/schemas/finance-cash'
import { normalizeFinanceMoney } from '../finance-money/index.js'
import { loadActiveCashAccount } from './accounts.js'
import { cashOriginalSha256, readCashOriginal } from './original.js'
import { calculateReceiptLines, readReceiptLines } from './receipt-lines.js'
import { cashReceiptMatch, cashReceiptPeriodLocked, receiptBankLine } from './receipt-matching.js'
import { assertCashPeriodOpen } from './bank-period.js'
import { carryReceiptCategory, decideReceiptCategory, setExpenseCategory } from './receipt-category.js'
import { planCashEntryReversal, reverseCashEntry } from './reversal.js'
import { cashAmount, cashCurrency, cashDate, dayString, entryAmount, FinanceCashError } from './values.js'
import {
  financeBookKeyWhere,
  resolveFinanceEntityKey,
  type FinanceTenantScope,
} from '../finance-entities/scope.js'

type Tx = Prisma.TransactionClient
type ReceiptAction = Extract<FinanceCashCommand, { action: 'editReceipt' | 'postReceipt' | 'voidReceipt'
  | 'matchReceipt' | 'detachReceipt' | 'setReceiptLines' | 'categoriseReceipt' }>
const receiptFacts = {
  id: true, label: true, merchant: true, vatAmount: true, supplierId: true,
  currency: true, amount: true, issuedOn: true,
  filename: true, mime: true, receiptNumber: true, revision: true, voidedAt: true, matchedExisting: true,
  lineEvidence: true, lineTotal: true, categoryId: true, supplier: { select: { name: true } },
  payableBill: { select: { id: true, supplierId: true } },
  entries: { select: { id: true, accountId: true, description: true, bookedOn: true,
    account: { select: { name: true } }, matchedLine: receiptBankLine,
    reversedBy: { select: { id: true, bookedOn: true } } }, take: 1 },
} satisfies Prisma.FinanceCashReceiptSelect
type ReceiptRecord = Prisma.FinanceCashReceiptGetPayload<{ select: typeof receiptFacts }>
type CashEntryCommand = Extract<FinanceCashCommand, { action: 'entry' }>
type VoidCommand = Extract<ReceiptAction, { action: 'voidReceipt' }>

/** Digest of the downloadable evidence after the organisation's image metadata policy. */
export const receiptFileSha256 = (receipt: { originalSha256: string; storedSha256: string | null }) =>
  receipt.storedSha256?.replace(/^sha256:/, '') ?? receipt.originalSha256

export async function verifiedReceiptHash(tx: Tx, bookId: string, receiptId: string) {
  const source = await tx.financeCashReceipt.findUnique({ where: { bookId_id: { bookId, id: receiptId } },
    select: { original: true, originalSha256: true, originalAttachmentId: true, storedSha256: true } })
  if (!source) throw new FinanceCashError('not_found')
  const retainedDigest = receiptFileSha256(source)
  const hash = source.originalAttachmentId ? retainedDigest : source.original && cashOriginalSha256(source.original)
  if (!hash || !/^[0-9a-f]{64}$/.test(hash) || retainedDigest && retainedDigest !== hash)
    throw new FinanceCashError('conflict')
  return hash
}
const currentReceipt = async (tx: Tx, bookId: string, receiptId: string): Promise<ReceiptRecord> => {
  const receipt = await tx.financeCashReceipt.findUnique({
    where: { bookId_id: { bookId, id: receiptId } }, select: receiptFacts,
  })
  if (!receipt) throw new FinanceCashError('not_found')
  return receipt
}

const snapshot = (receipt: ReceiptRecord): FinanceCashReceiptSnapshot => {
  const currency = cashCurrency(receipt.currency)
  return { label: receipt.label, ...(receipt.merchant && { merchant: receipt.merchant }),
    ...(receipt.vatAmount && { vatAmount: cashAmount(currency, receipt.vatAmount) }),
    date: dayString(receipt.issuedOn), supplierId: receipt.supplierId,
    supplier: receipt.supplier?.name ?? null, receiptNumber: receipt.receiptNumber,
    money: { currency, amount: cashAmount(currency, receipt.amount) } }
}

export async function receiptDetails(tx: Tx, bookId: string,
  command: Extract<FinanceCashCommand, { action: 'receipt' | 'editReceipt' }>, previous?: ReceiptRecord) {
  const { label, date, supplierId, money } = command
  const amount = entryAmount(money.currency, money.amount)
  if (amount.startsWith('-')) throw new FinanceCashError('invalid')
  if (supplierId && !await tx.financeCashSupplier.findUnique({ where: { bookId_id: { bookId, id: supplierId } },
    select: { id: true } })) throw new FinanceCashError('not_found')
  const vat = command.vatAmount === undefined ? previous?.vatAmount?.toFixed() : command.vatAmount
  if (vat && previous && command.vatAmount === undefined && previous.currency !== money.currency)
    throw new FinanceCashError('conflict')
  const vatAmount = vat == null ? null : normalizeFinanceMoney({ currency: money.currency, amount: vat }).amount
  if (vatAmount && new Prisma.Decimal(vatAmount).gt(amount)) throw new FinanceCashError('invalid')
  return { label, merchant: command.merchant === undefined ? previous?.merchant ?? null : command.merchant, vatAmount,
    issuedOn: cashDate(date), supplierId, currency: money.currency, amount, receiptNumber: command.receiptNumber ?? '' }
}

async function recordReceiptChange(tx: Tx, receipt: ReceiptRecord,
  content: Omit<Prisma.FinanceCashReceiptChangeCreateWithoutReceiptInput, 'revision' | 'actorId'>,
  actorId: string,
  data: Prisma.FinanceCashReceiptUncheckedUpdateInput = {}) {
  await tx.financeCashReceipt.update({ where: { id: receipt.id }, data: { ...data,
    revision: { increment: 1 }, changes: { create: { ...content, actorId, revision: receipt.revision + 1 } } } })
}

async function postReceipt(tx: Tx, bookId: string, receipt: ReceiptRecord,
  accountId: string, date: string, actorId: string, legacy?: CashEntryCommand) {
  if (receipt.voidedAt || receipt.entries.length || receipt.payableBill) throw new FinanceCashError('conflict')
  if (receipt.lineTotal && !receipt.lineTotal.equals(receipt.amount)) throw new FinanceCashError('receipt_line_total')
  const account = await loadActiveCashAccount(tx, bookId, accountId)
  if (account.currency !== receipt.currency) throw new FinanceCashError(legacy ? 'conflict' : 'receipt_currency')
  const bookedOn = cashDate(date)
  if (bookedOn < account.openedOn) throw new FinanceCashError('invalid')
  await assertCashPeriodOpen(tx, bookId, accountId, bookedOn)
  const amount = cashAmount(cashCurrency(receipt.currency), receipt.amount.negated())
  const supplierId = receipt.supplierId ?? legacy?.supplierId
  if (legacy && (entryAmount(account.currency, legacy.amount) !== amount
    || (legacy.supplierId && receipt.supplierId && legacy.supplierId !== receipt.supplierId))) {
    throw new FinanceCashError('conflict')
  }
  if (supplierId && !receipt.supplierId && !await tx.financeCashSupplier.findUnique({
    where: { bookId_id: { bookId, id: supplierId } }, select: { id: true },
  })) throw new FinanceCashError('not_found')
  const entry = await tx.financeCashEntry.create({ data: { bookId, accountId, bookedOn, amount,
    description: legacy?.description ?? receipt.label, receiptId: receipt.id, supplierId }, select: { id: true } })
  await carryReceiptCategory(tx, bookId, entry.id, receipt.categoryId, actorId)
  await recordReceiptChange(tx, receipt, { kind: 'posted' }, actorId)
  return entry.id
}

/** Accept original entry requests from older clients through the same receipt lifecycle. */
export async function postLegacyReceipt(
  tx: Tx, bookId: string, receiptId: string, command: CashEntryCommand, actorId: string,
) {
  const receipt = await currentReceipt(tx, bookId, receiptId)
  return postReceipt(tx, bookId, receipt, command.accountId, command.date, actorId, command)
}

async function changeExistingMatch(tx: Tx, bookId: string, receipt: ReceiptRecord, actorId: string,
  command: Extract<ReceiptAction, { action: 'matchReceipt' | 'detachReceipt' }>) {
  if (command.action === 'matchReceipt') {
    const movementLink = await cashReceiptMatch(tx, bookId, receipt.id, command.entryId)
    if (!movementLink) throw new FinanceCashError('conflict')
    await tx.financeCashEntry.update({ where: { bookId_id: { bookId, id: command.entryId } },
      data: { receiptId: receipt.id } })
    await carryReceiptCategory(tx, bookId, command.entryId, receipt.categoryId, actorId)
    await recordReceiptChange(tx, receipt, { kind: 'matched', movementLink }, actorId, { matchedExisting: true })
    return receipt.id
  }
  const entry = receipt.entries[0]
  if (!receipt.matchedExisting || entry?.id !== command.entryId) throw new FinanceCashError('conflict')
  if (await cashReceiptPeriodLocked(tx, bookId, entry)) throw new FinanceCashError('closed_period')
  await tx.financeCashEntry.update({ where: { bookId_id: { bookId, id: entry.id } }, data: { receiptId: null } })
  await recordReceiptChange(tx, receipt, { kind: 'detached', reason: command.reason,
    movementLink: {
      id: entry.id, title: entry.description, account: entry.account.name, date: dayString(entry.bookedOn),
    },
  }, actorId, { matchedExisting: false })
  return receipt.id
}

async function categoriseReceipt(tx: Tx, bookId: string, receipt: ReceiptRecord, actorId: string,
  { categoryId, entryId }: Extract<ReceiptAction, { action: 'categoriseReceipt' }>) {
  const expense = receipt.entries[0]
  // The decision classifies exactly the expense it was admitted for.
  if ((expense?.id ?? null) !== entryId || expense?.reversedBy) throw new FinanceCashError('conflict')
  const categoryDecision = await decideReceiptCategory(tx, bookId, receipt.id, categoryId)
  if (expense) await setExpenseCategory(tx, bookId, expense.id, categoryId, actorId)
  await recordReceiptChange(tx, receipt, { kind: 'categorised', categoryDecision }, actorId, { categoryId })
  return receipt.id
}

function receiptVoidMovement(receipt: ReceiptRecord, command: VoidCommand) {
  if (receipt.matchedExisting) throw new FinanceCashError('conflict')
  const original = receipt.entries[0]
  if (original?.matchedLine) throw new FinanceCashError('matched_receipt')
  if (!original) {
    if (command.date) throw new FinanceCashError('invalid')
    return null
  }
  if (!command.date || command.date < dayString(original.bookedOn)) throw new FinanceCashError('invalid')
  return { entryId: original.id, date: command.date, description: original.description }
}

export async function readCashReceiptVoidPlan(tx: Tx, bookId: string, command: VoidCommand) {
  const receipt = await currentReceipt(tx, bookId, command.receiptId)
  if (receipt.revision !== command.expectedRevision || receipt.voidedAt || receipt.payableBill)
    throw new FinanceCashError('conflict')
  const movement = receiptVoidMovement(receipt, command)
  const legs = movement ? (await planCashEntryReversal(tx, bookId, movement)).legs : []
  return { receipt, legs, sha256: await verifiedReceiptHash(tx, bookId, receipt.id) }
}

export async function applyCashReceipt(tx: Tx, bookId: string, command: ReceiptAction, key: string, actorId: string) {
  const receipt = await currentReceipt(tx, bookId, command.receiptId)
  if (receipt.revision !== command.expectedRevision || receipt.voidedAt || receipt.payableBill) throw new FinanceCashError('conflict')
  if (command.action === 'matchReceipt' || command.action === 'detachReceipt')
    return changeExistingMatch(tx, bookId, receipt, actorId, command)
  if (command.action === 'categoriseReceipt') return categoriseReceipt(tx, bookId, receipt, actorId, command)
  if (command.action === 'postReceipt') {
    await postReceipt(tx, bookId, receipt, command.accountId, command.date, actorId)
    return receipt.id
  }
  if (command.action === 'setReceiptLines') {
    if (receipt.entries.length) throw new FinanceCashError('conflict')
    const currency = cashCurrency(receipt.currency)
    const previous = readReceiptLines(currency, receipt.lineEvidence, receipt.lineTotal)
    const next = calculateReceiptLines(currency, command.lines)
    await recordReceiptChange(tx, receipt, { kind: 'lines', previous }, actorId,
      { lineTotal: next.total, lineEvidence: next.rows.length ? next.rows : Prisma.DbNull })
    return receipt.id
  }
  if (command.action === 'editReceipt') {
    if (receipt.entries.length) throw new FinanceCashError('conflict')
    if (receipt.lineTotal && command.money.currency !== receipt.currency) throw new FinanceCashError('conflict')
    await recordReceiptChange(tx, receipt, { kind: 'edited', previous: snapshot(receipt) }, actorId,
      await receiptDetails(tx, bookId, command, receipt))
    return receipt.id
  }
  const movement = receiptVoidMovement(receipt, command)
  if (movement) await reverseCashEntry(tx, bookId, movement, key)
  await recordReceiptChange(tx, receipt, { kind: 'voided', reason: command.reason }, actorId, { voidedAt: new Date() })
  return receipt.id
}

type CashBookScope = FinanceTenantScope
export async function readCashReceipt(db: PrismaClient, scope: CashBookScope,
  receiptId: string, historyPage: number, access: Pick<FinanceCashReceiptDetail, 'write' | 'post' | 'void' | 'link'>) {
  return db.$transaction(async tx => {
    const resolved = await resolveFinanceEntityKey(tx, scope, scope.entityId ?? scope.entityKey)
    const book = await tx.financeCashBook.findUnique({
      where: financeBookKeyWhere({
        organizationId: scope.organizationId, teamId: scope.teamId, entityKey: resolved.entityKey,
      }),
      select: { id: true },
    })
    if (!book) throw new FinanceCashError('not_found')
    const receipt = await currentReceipt(tx, book.id, receiptId)
    const size = FINANCE_RECEIPT_HISTORY_PAGE_SIZE
    const where = { bookId: book.id, receiptId }
    const history = await tx.financeCashReceiptChange.findMany({ where, orderBy: { revision: 'desc' },
      skip: (historyPage - 1) * size, take: size })
    const historyTotal = await tx.financeCashReceiptChange.count({ where })
    const movement = receipt.entries[0]
    const lines = receipt.lineTotal
      ? readReceiptLines(cashCurrency(receipt.currency), receipt.lineEvidence, receipt.lineTotal) : undefined
    const existing = movement && receipt.matchedExisting
      ? { existing: true, locked: await cashReceiptPeriodLocked(tx, book.id, movement) } : undefined
    return FinanceCashReceiptDetailSchema.parse({
      organizationId: scope.organizationId, teamId: scope.teamId,
      id: receipt.id, ...snapshot(receipt), ...access,
      ...(lines && { lines }),
      revision: receipt.revision, filename: receipt.filename, originalMime: receipt.mime,
      status: receipt.voidedAt ? 'voided' : movement ? 'posted' : 'unposted',
      ...(receipt.payableBill && { payableBill: receipt.payableBill }),
      movement: movement ? { id: movement.id, account: movement.account.name, date: dayString(movement.bookedOn),
        matched: Boolean(movement.matchedLine),
        ...existing,
        reversal: movement.reversedBy
          ? { id: movement.reversedBy.id, date: dayString(movement.reversedBy.bookedOn) } : null,
      } : null,
      historyPage, historyTotal,
      history: history.map(({
        previous, reason, revision, kind, recordedAt, movementLink, actorId, categoryDecision,
      }) => ({
        revision, kind, actorId, ...(kind === 'categorised' && categoryDecision as Prisma.JsonObject),
        recordedAt: recordedAt.toISOString(), ...((kind === 'edited' || kind === 'lines') && { previous }),
        ...((kind === 'matched' || kind === 'detached') && { movement: movementLink }),
        ...((kind === 'voided' || kind === 'detached') && { reason }) })),
    })
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
}

/** The saved original: from FileService, or the retained bytes of a receipt saved before that. */
export async function readCashReceiptOriginal(db: PrismaClient, scope: CashBookScope, receiptId: string,
  files: FileService | null | undefined) {
  const resolved = await resolveFinanceEntityKey(db, scope, scope.entityId ?? scope.entityKey)
  const bookScope = {
    organizationId: scope.organizationId,
    teamId: scope.teamId,
    entityKey: resolved.entityKey,
  }
  const receipt = await db.financeCashReceipt.findFirst({
    where: { id: receiptId, book: bookScope },
    select: {
      filename: true, mime: true, original: true, originalSha256: true,
      originalAttachmentId: true, storedSha256: true,
    },
  })
  if (!receipt) throw new FinanceCashError('not_found')
  const original = await readCashOriginal(files, scope.organizationId, receipt, receiptFileSha256(receipt))
  return { filename: receipt.filename, mime: receipt.mime, original }
}
