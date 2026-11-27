import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { cashBusinessDate } from '@nessie/schemas/finance-cash'
import { FINANCE_PAYABLE_PAGE_SIZE, FinancePayablePageSchema,
  type FinancePayableCommand, type FinancePayableQuery } from '@nessie/schemas/finance-payables'
import { prepareFinanceNativeAccess } from '../finance-native-access.js'
import { loadActiveCashAccount } from '../finance-cash/accounts.js'
import { canUseFinanceCashAction } from '../finance-cash/service.js'
import { postToCashAccount } from '../finance-cash/posting.js'
import { reverseCashEntry } from '../finance-cash/reversal.js'
import { amountWithCurrency, cashDate, dayString, entryAmount, FinanceCashError } from '../finance-cash/values.js'

type Tx = Prisma.TransactionClient
type Bill = Prisma.FinancePayableBillGetPayload<object>
type Position = { id: string; due: Prisma.Decimal; voidedOn: Date | null }
const pageSize = FINANCE_PAYABLE_PAGE_SIZE

// PostgreSQL numeric sums retain minor units across all records, including totals wider than a bill.
const outstandingAt = (cutoff?: Date) => Prisma.sql`bill.amount - COALESCE((
  SELECT sum(CASE WHEN adjustment.kind IN ('reversal', 'credit_reversal') THEN -adjustment.amount ELSE adjustment.amount END)
  FROM finance_payable_adjustments adjustment WHERE adjustment.book_id = bill.book_id AND adjustment.bill_id = bill.id
  ${cutoff ? Prisma.sql`AND adjustment.recorded_on <= ${cutoff}::date` : Prisma.empty}
), 0)`
const outstanding = outstandingAt()
const position = (tx: Tx, bookId: string, billIds: string[]) => billIds.length
  ? tx.$queryRaw<Position[]>`SELECT bill.id, ${outstanding} AS due, cancellation.recorded_on AS "voidedOn"
    FROM finance_payable_bills bill
    LEFT JOIN finance_payable_adjustments cancellation
      ON cancellation.book_id = bill.book_id AND cancellation.bill_id = bill.id AND cancellation.kind = 'void'
    WHERE bill.book_id = ${bookId}::uuid AND bill.id IN (${Prisma.join(billIds.map(id => Prisma.sql`${id}::uuid`))})`
  : Promise.resolve([] as Position[])

export async function readCashReportPayables(tx: Tx, bookId: string, until: string) {
  const cutoff = cashDate(until)
  const rows = await tx.$queryRaw<{
    id: string; reference: string; dueDate: Date; issuedOn: Date; currency: string; amount: Prisma.Decimal;
    outstanding: Prisma.Decimal; supplierId: string; supplierName: string; receiptId: string | null;
    voidedOn: Date | null
  }[]>`
    SELECT bill.id, bill.reference, bill.due_on AS "dueDate", bill.issued_on AS "issuedOn", bill.currency,
      bill.amount, ${outstandingAt(cutoff)} AS outstanding, supplier.id AS "supplierId",
      supplier.name AS "supplierName",
      bill.source_receipt_id AS "receiptId", cancellation.recorded_on AS "voidedOn"
    FROM finance_payable_bills bill
    JOIN finance_cash_suppliers supplier ON supplier.book_id = bill.book_id AND supplier.id = bill.supplier_id
    LEFT JOIN finance_payable_adjustments cancellation
      ON cancellation.book_id = bill.book_id AND cancellation.bill_id = bill.id AND cancellation.kind = 'void'
      AND cancellation.recorded_on <= ${cutoff}::date
    WHERE bill.book_id = ${bookId}::uuid AND bill.issued_on <= ${cutoff}::date
    ORDER BY bill.issued_on, bill.id`
  return rows.map(({ voidedOn, ...row }) => ({ ...row,
    dueDate: dayString(row.dueDate), issuedOn: dayString(row.issuedOn),
    ...amountWithCurrency(row.currency, row.amount),
    outstanding: amountWithCurrency(row.currency, row.outstanding).amount,
    ...(voidedOn && { voidedOn: dayString(voidedOn) }) }))
}

function mapBill(bill: Bill, positions: Position[]) {
  const current = positions.find(row => row.id === bill.id)
  if (!current) throw new FinanceCashError('not_found')
  return { id: bill.id, reference: bill.reference, issuedOn: dayString(bill.issuedOn), dueOn: dayString(bill.dueOn),
    revision: bill.revision, sourceReceiptId: bill.sourceReceiptId,
    total: amountWithCurrency(bill.currency, bill.amount),
    due: amountWithCurrency(bill.currency, current.due), voidedOn: current.voidedOn && dayString(current.voidedOn) }
}

export async function readFinancePayables(
  db: PrismaClient, actor: AuthorizedActionContext, query: FinancePayableQuery,
) {
  const access = await prepareFinanceNativeAccess(db, actor, { resourceType: 'finance_cash', action: 'view' })
  const { organizationId, teamId } = access
  const { supplierId, billId, page } = query
  const skip = (page - 1) * pageSize
  try {
    const write = await canUseFinanceCashAction(db, actor, 'create')
    return await db.$transaction(async tx => {
      const supplier = await tx.financeCashSupplier.findFirst({
        where: { id: supplierId, book: { organizationId, teamId } },
        select: { id: true, name: true, reference: true, bookId: true },
      })
      if (!supplier) throw new FinanceCashError('not_found')
      const { bookId, ...publicSupplier } = supplier
      const where = { bookId, supplierId }
      const balances = await tx.$queryRaw<{ currency: string; amount: Prisma.Decimal }[]>`
        SELECT currency, sum(${outstanding}) AS amount FROM finance_payable_bills bill
        WHERE book_id = ${bookId}::uuid AND supplier_id = ${supplierId}::uuid
        GROUP BY currency HAVING sum(${outstanding}) > 0 ORDER BY currency`
      const base = { organizationId, teamId, write, page, supplier: publicSupplier,
        balances: balances.map(row => amountWithCurrency(row.currency, row.amount)) }
      if (billId) {
        const bill = await tx.financePayableBill.findFirst({ where: { ...where, id: billId } })
        if (!bill) throw new FinanceCashError('not_found')
        const rows = await tx.financePayableAdjustment.findMany({ where: { bookId, billId },
          orderBy: { revision: 'desc' }, skip, take: pageSize, include: {
            creditReversal: { select: { id: true } }, reversesCredit: { select: { reference: true } }, entry: {
            select: { reversedBy: { select: { id: true } }, matchedLine: { select: { id: true } },
              account: { select: { archivedAt: true } } },
          } } })
        const positions = await position(tx, bookId, [bill.id])
        const details = mapBill(bill, positions)
        const canVoid = Boolean(write && !details.voidedOn && positions[0]?.due.equals(bill.amount))
        const selectedBill = { ...details, canVoid,
          adjustmentCount: bill.revision - 1,
          adjustments: rows.map(row => ({ id: row.id, kind: row.kind, reference: row.reference,
            date: dayString(row.recordedOn), money: amountWithCurrency(bill.currency, row.amount), entryId: row.entryId,
            reversesReference: row.reversesCredit?.reference,
            canReverse: Boolean(write && !details.voidedOn && (row.kind === 'credit' && !row.creditReversal
              || row.kind === 'payment' && row.entry && !row.entry.reversedBy
                && !row.entry.matchedLine && !row.entry.account.archivedAt)) })) }
        return FinancePayablePageSchema.parse({ ...base, bills: [], count: 0, selectedBill })
      }
      const bills = await tx.financePayableBill.findMany({
        where, orderBy: [{ dueOn: 'asc' }, { id: 'asc' }], skip, take: pageSize,
      })
      const positions = await position(tx, bookId, bills.map(bill => bill.id))
      return FinancePayablePageSchema.parse({ ...base, bills: bills.map(bill => mapBill(bill, positions)),
        count: await tx.financePayableBill.count({ where }), selectedBill: null })
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  } finally { await access.recheckDelivery(db) }
}

async function apply(tx: Tx, bookId: string, reportingTimezone: string, command: FinancePayableCommand, key: string) {
  if (command.action === 'bill') {
    const { supplierId, reference, issuedOn, dueOn, money, sourceReceiptId } = command
    if (dueOn < issuedOn || money.amount.startsWith('-')) throw new FinanceCashError('invalid')
    const amount = entryAmount(money.currency, money.amount)
    if (!await tx.financeCashSupplier.findFirst({ where: { bookId, id: supplierId }, select: { id: true } }))
      throw new FinanceCashError('not_found')
    if (sourceReceiptId) {
      const receipt = await tx.financeCashReceipt.findFirst({ where: { bookId, id: sourceReceiptId },
        select: { supplierId: true, currency: true, amount: true, lineTotal: true, voidedAt: true,
          entries: { select: { id: true }, take: 1 } } })
      if (!receipt) throw new FinanceCashError('not_found')
      if (receipt.voidedAt || receipt.entries.length || receipt.currency !== money.currency
        || !receipt.amount.equals(amount) || (receipt.lineTotal && !receipt.lineTotal.equals(amount))
        || (receipt.supplierId && receipt.supplierId !== supplierId))
        throw new FinanceCashError('conflict')
    }
    return (await tx.financePayableBill.create({ data: { bookId, supplierId, reference, sourceReceiptId,
      issuedOn: cashDate(issuedOn), dueOn: cashDate(dueOn), currency: money.currency, amount } })).id
  }
  const { billId, date, reference, action } = command
  const bill = await tx.financePayableBill.findFirst({ where: { bookId, id: billId } })
  if (!bill) throw new FinanceCashError('not_found')
  if (bill.revision !== command.expectedRevision) throw new FinanceCashError('conflict')
  const [current] = await position(tx, bookId, [billId])
  if (!current || current.voidedOn) throw new FinanceCashError('conflict')
  const recordedOn = cashDate(date)
  if (recordedOn < bill.issuedOn || date > cashBusinessDate(new Date(), reportingTimezone))
    throw new FinanceCashError('invalid')
  let entryId: string | null = null
  let reversesCreditId: string | null = null
  const kind = action === 'reverseCredit' ? 'credit_reversal' : action === 'voidBill' ? 'void' : action
  let amount: Prisma.Decimal
  if (action === 'voidBill') {
    const later = await tx.financePayableAdjustment.findFirst({
      where: { bookId, billId, recordedOn: { gt: recordedOn } }, select: { id: true },
    })
    if (later) throw new FinanceCashError('invalid')
    if (!current.due.equals(bill.amount)) throw new FinanceCashError('conflict')
    amount = bill.amount
  } else if (action === 'reverseCredit') {
    const credit = await tx.financePayableAdjustment.findFirst({
      where: { bookId, billId, id: command.adjustmentId, kind: 'credit' },
      select: { id: true, amount: true, recordedOn: true, creditReversal: { select: { id: true } } },
    })
    if (!credit) throw new FinanceCashError('not_found')
    if (credit.creditReversal) throw new FinanceCashError('conflict')
    if (recordedOn < credit.recordedOn) throw new FinanceCashError('invalid')
    amount = credit.amount
    reversesCreditId = credit.id
  } else if (action === 'reversal') {
    const payment = await tx.financePayableAdjustment.findFirst({
      where: { bookId, billId, id: command.adjustmentId, kind: 'payment' },
      select: { amount: true, entry: { select: { id: true, accountId: true } } } })
    if (!payment?.entry) throw new FinanceCashError('not_found')
    amount = payment.amount
    await loadActiveCashAccount(tx, bookId, payment.entry.accountId)
    entryId = await reverseCashEntry(tx, bookId, { entryId: payment.entry.id, date, description: reference },
      key, { allowPayable: true })
  } else {
    amount = new Prisma.Decimal(entryAmount(bill.currency, command.amount))
    // Backdated adjustments also have to fit the balance on each subsequent day.
    const [limit] = await tx.$queryRaw<{ available: Prisma.Decimal }[]>`
      WITH daily AS (
        SELECT recorded_on AS day, sum(CASE WHEN kind IN ('reversal', 'credit_reversal') THEN amount ELSE -amount END) AS effect
        FROM finance_payable_adjustments WHERE book_id = ${bookId}::uuid AND bill_id = ${billId}::uuid
        GROUP BY recorded_on
        UNION ALL SELECT ${recordedOn}::date, 0
      ), running AS (
        SELECT day, ${bill.amount} + sum(effect) OVER (ORDER BY day) AS balance FROM daily
      )
      SELECT min(balance) AS available FROM running WHERE day >= ${recordedOn}::date`
    if (!limit || amount.greaterThan(limit.available)) throw new FinanceCashError('conflict')
    if (action === 'payment') {
      const account = await loadActiveCashAccount(tx, bookId, command.accountId)
      if (account.currency !== bill.currency) throw new FinanceCashError('invalid')
      entryId = await postToCashAccount(tx, bookId, { action: 'entry', accountId: account.id, date,
        amount: amountWithCurrency(bill.currency, amount.negated()).amount, description: reference, receiptId: null,
        supplierId: bill.supplierId }, key)
    }
  }
  await tx.financePayableAdjustment.create({ data: { bookId, billId, kind, reference, recordedOn,
    entryId, reversesCreditId, amount, revision: bill.revision + 1 } })
  await tx.financePayableBill.update({ where: { id: billId }, data: { revision: { increment: 1 } } })
  return billId
}

export async function saveFinancePayable(db: PrismaClient, actor: AuthorizedActionContext, key: string,
  command: FinancePayableCommand) {
  const access = await prepareFinanceNativeAccess(db, actor, { resourceType: 'finance_cash', action: 'create' })
  const { organizationId, teamId, sponsorUserId: actorId } = access
  const inputHash = createHash('sha256').update(JSON.stringify(['payables', command])).digest('hex')
  try {
    return await db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'finance-cash:' + organizationId + ':' + teamId},0))`
      await access.lockForCommit(tx)
      await access.consume(tx)
      const book = await tx.financeCashBook.findUnique({ where: { organizationId_teamId: { organizationId, teamId } },
        select: { id: true, reportingTimezone: true } })
      if (!book) throw new FinanceCashError('not_found')
      const bookId = book.id
      const existing = await tx.financeCashMutation.findUnique({ where: { bookId_key: { bookId, key } } })
      if (existing && (existing.inputHash !== inputHash || existing.actorId !== actorId)) throw new FinanceCashError('conflict')
      const resultId = existing?.resultId ?? await apply(tx, bookId, book.reportingTimezone, command, key)
      if (!existing) await tx.financeCashMutation.create({ data: { bookId, key, actorId, inputHash, resultId } })
      await access.consume(tx)
      return { key, resultId }
    }, { timeout: 30000 })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new FinanceCashError('conflict')
    throw error
  } finally { await access.recheckDelivery(db) }
}
