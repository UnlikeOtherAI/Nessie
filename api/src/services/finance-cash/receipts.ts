import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import {
  FINANCE_RECEIPT_HISTORY_PAGE_SIZE,
  FinanceCashReceiptDetailSchema,
  type FinanceCashCommand,
  type FinanceCashReceiptDetail,
  type FinanceCashReceiptSnapshot,
} from '@nessie/schemas/finance-cash'
import { loadActiveCashAccount } from './accounts.js'
import { calculateReceiptLines, readReceiptLines } from './receipt-lines.js'
import { cashReceiptMatch, cashReceiptPeriodLocked, receiptBankLine } from './receipt-matching.js'
import { assertCashPeriodOpen } from './bank-period.js'
import { reverseCashEntry } from './reversal.js'
import { cashAmount, cashCurrency, cashDate, dayString, entryAmount, FinanceCashError, receiptBytes } from './values.js'

type Tx = Prisma.TransactionClient
type ReceiptAction = Extract<FinanceCashCommand, { action: 'receipt' | 'editReceipt' | 'postReceipt' | 'voidReceipt' | 'matchReceipt' | 'detachReceipt' | 'setReceiptLines' }>
const receiptFacts = {
  id: true, label: true, supplierId: true, currency: true, amount: true, issuedOn: true,
  filename: true, mime: true, receiptNumber: true, revision: true, voidedAt: true, matchedExisting: true,
  lineEvidence: true, lineTotal: true, supplier: { select: { name: true } },
  payableBill: { select: { id: true, supplierId: true } },
  entries: { select: { id: true, accountId: true, description: true, bookedOn: true,
    account: { select: { name: true } }, matchedLine: receiptBankLine,
    reversedBy: { select: { id: true, bookedOn: true } } }, take: 1 },
} satisfies Prisma.FinanceCashReceiptSelect
type ReceiptRecord = Prisma.FinanceCashReceiptGetPayload<{ select: typeof receiptFacts }>
type CashEntryCommand = Extract<FinanceCashCommand, { action: 'entry' }>

const hashOriginal = (value: Uint8Array) => createHash('sha256').update(value).digest('hex')
const currentReceipt = async (tx: Tx, bookId: string, receiptId: string): Promise<ReceiptRecord> => {
  const receipt = await tx.financeCashReceipt.findUnique({
    where: { bookId_id: { bookId, id: receiptId } }, select: receiptFacts,
  })
  if (!receipt) throw new FinanceCashError('not_found')
  return receipt
}

const snapshot = (receipt: ReceiptRecord): FinanceCashReceiptSnapshot => {
  const currency = cashCurrency(receipt.currency)
  return { label: receipt.label, date: dayString(receipt.issuedOn), supplierId: receipt.supplierId,
    supplier: receipt.supplier?.name ?? null, receiptNumber: receipt.receiptNumber,
    money: { currency, amount: cashAmount(currency, receipt.amount) } }
}

async function receiptDetails(tx: Tx, bookId: string, command: Extract<ReceiptAction, { action: 'receipt' | 'editReceipt' }>) {
  const { label, date, supplierId, money } = command
  const amount = entryAmount(money.currency, money.amount)
  if (amount.startsWith('-')) throw new FinanceCashError('invalid')
  if (supplierId && !await tx.financeCashSupplier.findUnique({ where: { bookId_id: { bookId, id: supplierId } },
    select: { id: true } })) throw new FinanceCashError('not_found')
  return { label, issuedOn: cashDate(date), supplierId, currency: money.currency, amount, receiptNumber: command.receiptNumber ?? '' }
}

async function saveReceiptOriginal(tx: Tx, bookId: string, command: Extract<ReceiptAction, { action: 'receipt' }>, actorId: string) {
  const original = receiptBytes(command)
  const originalSha256 = hashOriginal(original)
  const details = await receiptDetails(tx, bookId, command)
  const duplicate = await tx.financeCashReceipt.findFirst({ where: { bookId, originalSha256, voidedAt: null },
    orderBy: { id: 'asc' }, select: { ...receiptFacts,
      changes: { where: { revision: 1, kind: 'saved' }, select: { actorId: true }, take: 1 } } })
  if (duplicate) {
    if (duplicate.changes[0]?.actorId !== actorId) throw new FinanceCashError('duplicate_receipt')
    // Identical uploads are retriable under a new key. Edits must use the current
    // receipt and its revision so that an upload cannot overwrite saved facts.
    if (duplicate.label === details.label && duplicate.currency === details.currency
      && duplicate.amount.equals(details.amount)
      && duplicate.issuedOn.getTime() === details.issuedOn.getTime() && duplicate.supplierId === details.supplierId
      && duplicate.receiptNumber === details.receiptNumber) return duplicate.id
    throw new FinanceCashError('duplicate_receipt', duplicate.id)
  }
  return (await tx.financeCashReceipt.create({ data: { bookId, ...details, original: Uint8Array.from(original),
    originalSha256, filename: command.filename, mime: command.mime,
    changes: { create: { kind: 'saved', revision: 1, actorId } } }, select: { id: true } })).id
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

export async function applyCashReceipt(tx: Tx, bookId: string, command: ReceiptAction, key: string, actorId: string) {
  if (command.action === 'receipt') return saveReceiptOriginal(tx, bookId, command, actorId)
  const receipt = await currentReceipt(tx, bookId, command.receiptId)
  if (receipt.revision !== command.expectedRevision || receipt.voidedAt || receipt.payableBill) throw new FinanceCashError('conflict')
  if (command.action === 'matchReceipt' || command.action === 'detachReceipt')
    return changeExistingMatch(tx, bookId, receipt, actorId, command)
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
      await receiptDetails(tx, bookId, command))
    return receipt.id
  }
  const original = receipt.entries[0]
  if (receipt.matchedExisting) throw new FinanceCashError('conflict')
  if (original?.matchedLine) throw new FinanceCashError('matched_receipt')
  if (original) {
    if (!command.date || command.date < dayString(original.bookedOn)) throw new FinanceCashError('invalid')
    await assertCashPeriodOpen(tx, bookId, original.accountId, cashDate(command.date))
    await reverseCashEntry(tx, bookId, {
      entryId: original.id, date: command.date, description: original.description,
    }, key)
  } else if (command.date) throw new FinanceCashError('invalid')
  await recordReceiptChange(tx, receipt, { kind: 'voided', reason: command.reason }, actorId, { voidedAt: new Date() })
  return receipt.id
}

type CashBookScope = { organizationId: string; teamId: string }
export async function readCashReceipt(db: PrismaClient, scope: CashBookScope,
  receiptId: string, historyPage: number, access: Pick<FinanceCashReceiptDetail, 'write' | 'post' | 'void' | 'link'>) {
  return db.$transaction(async tx => {
    const book = await tx.financeCashBook.findUnique({
      where: { organizationId_teamId: scope }, select: { id: true },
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
    return FinanceCashReceiptDetailSchema.parse({ ...scope, id: receipt.id, ...snapshot(receipt), ...access,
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
      history: history.map(({ previous, reason, revision, kind, recordedAt, movementLink, actorId }) => ({
        revision, kind, actorId,
        recordedAt: recordedAt.toISOString(), ...((kind === 'edited' || kind === 'lines') && { previous }),
        ...((kind === 'matched' || kind === 'detached') && { movement: movementLink }),
        ...((kind === 'voided' || kind === 'detached') && { reason }) })),
    })
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
}

export async function readCashReceiptOriginal(db: PrismaClient, scope: CashBookScope, receiptId: string) {
  const receipt = await db.financeCashReceipt.findFirst({ where: { id: receiptId, book: scope },
    select: { filename: true, mime: true, original: true, originalSha256: true } })
  if (!receipt) throw new FinanceCashError('not_found')
  if (hashOriginal(receipt.original) !== receipt.originalSha256) throw new Error('Receipt original checksum mismatch')
  return receipt
}
