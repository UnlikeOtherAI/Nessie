import { Prisma, type PrismaClient } from '@prisma/client'
import {
  FINANCE_RECEIPT_MATCH_PAGE_SIZE, FinanceCashReceiptMatchPageSchema,
  type FinanceCashReceiptLink, type FinanceCashReceiptMatchPage,
} from '@nessie/schemas/finance-cash'
import { latestClosedCashPeriod } from './bank-period.js'
import { dayString } from './values.js'
import {
  financeBookKeyWhere,
  resolveFinanceEntityKey,
  type FinanceTenantScope,
} from '../finance-entities/scope.js'

type Tx = Prisma.TransactionClient
type Scope = FinanceTenantScope
type Source = FinanceCashReceiptMatchPage['source']
type Candidate = FinanceCashReceiptMatchPage['candidates'][number]
type MatchingPair = {
  entryId: string; title: string; account: string; bookedOn: Date; entrySupplier: string | null
  receiptId: string; label: string; issuedOn: Date; receiptSupplier: string | null; receiptRevision: number
}

const limit = FINANCE_RECEIPT_MATCH_PAGE_SIZE

// Candidate discovery and the final write check use the same predicate. The write
// runs under the cash-book lock, which also serializes statement reconciliation.
function matchingPairs(tx: Tx, bookId: string, anchor: Prisma.Sql, order: Prisma.Sql, take: number, skip: number) {
  return tx.$queryRaw<MatchingPair[]>`
    SELECT entry.id AS "entryId", entry.description AS title, account.name AS account,
      entry.booked_on AS "bookedOn", entry_supplier.name AS "entrySupplier",
      receipt.id AS "receiptId", receipt.label, receipt.issued_on AS "issuedOn",
      receipt_supplier.name AS "receiptSupplier", receipt.revision AS "receiptRevision"
    FROM finance_cash_entries entry
    JOIN finance_cash_accounts account ON account.book_id = entry.book_id AND account.id = entry.account_id
    JOIN finance_cash_receipts receipt ON receipt.book_id = entry.book_id
      AND receipt.currency = account.currency AND receipt.amount = -entry.amount
    LEFT JOIN finance_cash_suppliers entry_supplier
      ON entry_supplier.book_id = entry.book_id AND entry_supplier.id = entry.supplier_id
    LEFT JOIN finance_cash_suppliers receipt_supplier
      ON receipt_supplier.book_id = receipt.book_id AND receipt_supplier.id = receipt.supplier_id
    LEFT JOIN finance_cash_statement_lines line ON line.book_id = entry.book_id
      AND line.account_id = entry.account_id AND line.id = entry.matched_line_id
    WHERE entry.book_id = ${bookId}::uuid AND ${anchor}
      AND entry.amount < 0 AND entry.transfer_key IS NULL AND entry.receipt_id IS NULL AND entry.reverses_id IS NULL
      AND entry.transfer_fee_for_id IS NULL AND receipt.voided_at IS NULL AND NOT receipt.matched_existing
      AND NOT EXISTS (
        SELECT 1 FROM finance_payable_adjustments adjustment
        WHERE adjustment.book_id = entry.book_id AND adjustment.entry_id = entry.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM finance_payable_bills bill
        WHERE bill.book_id = receipt.book_id AND bill.source_receipt_id = receipt.id
      )
      AND (receipt.line_total IS NULL OR receipt.line_total = receipt.amount)
      AND (receipt.supplier_id IS NULL OR entry.supplier_id IS NULL OR receipt.supplier_id = entry.supplier_id)
      AND NOT EXISTS (
        SELECT 1 FROM finance_cash_entries associated WHERE associated.book_id = receipt.book_id
          AND associated.receipt_id = receipt.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM finance_cash_entries correction WHERE correction.account_id = entry.account_id
          AND correction.reverses_id = entry.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM finance_cash_statements statement WHERE statement.book_id = entry.book_id
          AND statement.account_id = entry.account_id AND statement.closed
          AND (statement.end_on >= LEAST(entry.booked_on, line.booked_on) OR statement.id = line.statement_id)
      )
    ORDER BY ${order}
    LIMIT ${take} OFFSET ${skip}
  `
}

function movementFact(pair: MatchingPair): FinanceCashReceiptLink {
  return { id: pair.entryId, title: pair.title, account: pair.account, date: dayString(pair.bookedOn) }
}

export const receiptBankLine = {
  select: { id: true, bookedOn: true, statement: { select: { closed: true } } },
} as const
type BankLine = Prisma.FinanceCashStatementLineGetPayload<typeof receiptBankLine>
export async function cashReceiptPeriodLocked(
  tx: Tx, bookId: string, entry: { bookedOn: Date; accountId: string; matchedLine: BankLine | null },
) {
  if (entry.matchedLine?.statement?.closed) return true
  const closed = await latestClosedCashPeriod(tx, bookId, entry.accountId)
  return Boolean(closed && (entry.bookedOn <= closed || (entry.matchedLine && entry.matchedLine.bookedOn <= closed)))
}

export async function cashReceiptMatch(tx: Tx, bookId: string, receiptId: string, entryId: string) {
  const [pair] = await matchingPairs(tx, bookId,
    Prisma.sql`receipt.id = ${receiptId}::uuid AND entry.id = ${entryId}::uuid`, Prisma.sql`entry.id`, 1, 0)
  return pair ? movementFact(pair) : undefined
}

export async function readCashReceiptMatches(
  db: PrismaClient, scope: Scope, source: Source, sourceId: string, page: number,
) {
  return db.$transaction(async tx => {
    const resolved = await resolveFinanceEntityKey(tx, scope, scope.entityId ?? scope.entityKey)
    const book = await tx.financeCashBook.findUnique({
      where: financeBookKeyWhere({
        organizationId: scope.organizationId, teamId: scope.teamId, entityKey: resolved.entityKey,
      }),
      select: { id: true },
    })
    const fromReceipt = source === 'receipt'
    const anchor = fromReceipt ? Prisma.sql`receipt.id = ${sourceId}::uuid` : Prisma.sql`entry.id = ${sourceId}::uuid`
    const order = fromReceipt ? Prisma.sql`entry.booked_on DESC, entry.id` : Prisma.sql`receipt.issued_on DESC, receipt.id`
    const pairs = book ? await matchingPairs(tx, book.id, anchor, order, limit + 1, (page - 1) * limit) : []
    const candidates = pairs.slice(0, limit).map((pair): Candidate => ({
      ...(fromReceipt ? movementFact(pair)
        : { id: pair.receiptId, title: pair.label, account: pair.account, date: dayString(pair.issuedOn) }),
      supplier: fromReceipt ? pair.entrySupplier : pair.receiptSupplier,
      receiptRevision: pair.receiptRevision,
    }))
    return FinanceCashReceiptMatchPageSchema.parse({
      organizationId: scope.organizationId, teamId: scope.teamId, source, sourceId, page,
      hasNext: pairs.length > limit, candidates,
    })
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
}
