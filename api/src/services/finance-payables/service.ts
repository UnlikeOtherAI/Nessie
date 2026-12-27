import { createHash } from 'node:crypto'
import { Prisma, type FinanceCashAccount, type PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { cashBusinessDate } from '@nessie/schemas/finance-cash'
import { FINANCE_PAYABLE_PAGE_SIZE, FinancePayableEntryPageSchema, FinancePayablePageSchema,
  FinancePayableProposalReviewSchema,
  type FinancePayableCommand, type FinancePayableEffectReceipt, type FinancePayableQuery,
} from '@nessie/schemas/finance-payables'
import { FinanceNativeAccessError, prepareFinanceNativeAccess } from '../finance-native-access.js'
import { pairedFinanceCredentialId } from '../finance-paired-access.js'
import { receiptFileSha256 } from '../finance-cash/receipts.js'
import { loadActiveCashAccount } from '../finance-cash/accounts.js'
import { assertCashPeriodOpen } from '../finance-cash/bank-period.js'
import { canUseFinanceCashAction } from '../finance-cash/service.js'
import { recordCashMutation } from '../finance-cash/mutation-record.js'
import { postToCashAccount } from '../finance-cash/posting.js'
import { reverseCashEntry } from '../finance-cash/reversal.js'
import { amountWithCurrency, cashDate, dayString, entryAmount, FinanceCashError } from '../finance-cash/values.js'
import { choosePayableDebit, eligiblePayableDebit, payableDebitContext, payableDebitFacts } from './allocations.js'

import { outstandingAt } from './outstanding.js'
import { financeBookKeyWhere, financeBookScope, resolveFinanceBookScope, type FinanceEntityRef,
  type FinanceTenantScope } from '../finance-entities/scope.js'

type Tx = Prisma.TransactionClient
type Bill = Prisma.FinancePayableBillGetPayload<object>
type Position = { id: string; due: Prisma.Decimal; voidedOn: Date | null }
type Scope = FinanceTenantScope
type Operation = Pick<FinancePayableEffectReceipt, 'key' | 'actorId'>
type PayableEffect = Omit<FinancePayableEffectReceipt, keyof Operation>
type PayableApproval = {
  check(tx: Tx, replaying: boolean): Promise<void>
  complete(tx: Tx, receipt: FinancePayableEffectReceipt): Promise<void>
}
const pageSize = FINANCE_PAYABLE_PAGE_SIZE

export async function lockFinancePayableBook(tx: Tx, { organizationId, teamId }: Scope) {
  const key = 'finance-cash:' + organizationId + ':' + teamId
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))`
}

export async function readFinancePayableEntries(db: PrismaClient, actor: AuthorizedActionContext,
  { supplierId, billId, page, search }: Required<FinancePayableQuery> & { search: string },
  entityRef?: FinanceEntityRef) {
  const access = await prepareFinanceNativeAccess(db, actor, { resourceType: 'finance_cash', action: 'view' })
  const { organizationId, teamId } = access
  try {
    return await db.$transaction(async tx => {
      await access.consume(tx)
      const book = await financeBookScope(tx, access, entityRef?.entityId ?? entityRef?.entityKey)
      const bill = await tx.financePayableBill.findFirst({ where: {
        id: billId, supplierId, supplier: { book },
      }, include: { supplier: { include: { book: { select: { reportingTimezone: true } } } } } })
      if (!bill) throw new FinanceCashError('not_found')
      const [balance] = await position(tx, bill.bookId, [billId])
      const base = { organizationId, teamId, billId, page }
      if (!balance || balance.voidedOn || !balance.due.greaterThan(0))
        return FinancePayableEntryPageSchema.parse({ ...base, total: 0, entries: [] })
      const eligible = eligiblePayableDebit(bill)
      const where = { ...eligible,
        bookedOn: { ...eligible.bookedOn,
          lte: cashDate(cashBusinessDate(new Date(), bill.supplier.book.reportingTimezone)) },
        amount: { ...eligible.amount, gte: balance.due.negated() },
        ...(search && { description: { contains: search, mode: 'insensitive' as const } }),
      }
      const entries = await tx.financeCashEntry.findMany({ where, include: payableDebitContext,
        orderBy: [{ bookedOn: 'desc' }, { id: 'asc' }], take: pageSize, skip: (page - 1) * pageSize })
      return FinancePayableEntryPageSchema.parse({ ...base,
        total: await tx.financeCashEntry.count({ where }), entries: entries.map(payableDebitFacts),
      })
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  } finally { await access.recheckDelivery(db) }
}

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
  db: PrismaClient, actor: AuthorizedActionContext, query: FinancePayableQuery, entityRef?: FinanceEntityRef,
) {
  const access = await prepareFinanceNativeAccess(db, actor, { resourceType: 'finance_cash', action: 'view' })
  const { organizationId, teamId } = access
  const { supplierId, billId, page } = query
  const skip = (page - 1) * pageSize
  try {
    const write = await canUseFinanceCashAction(db, actor, 'create')
    return await db.$transaction(async tx => {
      const book = await financeBookScope(tx, access, entityRef?.entityId ?? entityRef?.entityKey)
      const supplier = await tx.financeCashSupplier.findFirst({
        where: { id: supplierId, book },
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
            creditReversal: { select: { id: true } }, reversesCredit: { select: { reference: true } },
            activeAllocation: { select: { entryId: true } }, reversesAllocation: { select: { reference: true } },
            entry: { select: { reversedBy: { select: { id: true } }, matchedLine: { select: { id: true } },
              account: { select: { archivedAt: true } } } },
          } })
        const positions = await position(tx, bookId, [bill.id])
        const details = mapBill(bill, positions)
        const canVoid = Boolean(write && !details.voidedOn && positions[0]?.due.equals(bill.amount))
        const selectedBill = { ...details, canVoid,
          adjustmentCount: bill.revision - 1,
          adjustments: rows.map(row => ({ id: row.id, kind: row.kind, reference: row.reference,
            date: dayString(row.recordedOn), money: amountWithCurrency(bill.currency, row.amount),
            entryId: row.existingEntryId ?? row.entryId,
            ...((row.existingEntryId || row.reversesAllocationId) && { allocation: true }),
            reversesReference: (row.reversesCredit ?? row.reversesAllocation)?.reference,
            operation: row.operationKey && row.operationActorId
              ? { key: row.operationKey, actorId: row.operationActorId } : null,
            canReverse: Boolean(write && !details.voidedOn && (row.kind === 'credit' && !row.creditReversal
              || row.kind === 'payment' && (row.activeAllocation || row.entry && !row.entry.reversedBy
                && !row.entry.matchedLine && !row.entry.account.archivedAt))) })) }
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

type NewBill = Extract<FinancePayableCommand, { action: 'bill' }>
type Change = Exclude<FinancePayableCommand, NewBill>
const supplierFields = { id: true, name: true, reference: true } as const

async function inspectNewBill(tx: Tx, bookId: string, command: NewBill) {
  const { supplierId, reference, issuedOn, dueOn, money, sourceReceiptId } = command
  if (dueOn < issuedOn || money.amount.startsWith('-')) throw new FinanceCashError('invalid')
  const amount = entryAmount(money.currency, money.amount)
  const supplier = await tx.financeCashSupplier.findFirst({ where: { bookId, id: supplierId }, select: supplierFields })
  if (!supplier) throw new FinanceCashError('not_found')
  if (await tx.financePayableBill.findFirst({ where: { bookId, supplierId, reference }, select: { id: true } }))
    throw new FinanceCashError('conflict')
  if (!sourceReceiptId) return { supplier, amount, receipt: null }
  const receipt = await tx.financeCashReceipt.findFirst({ where: { bookId, id: sourceReceiptId },
    select: { id: true, label: true, revision: true, originalSha256: true, storedSha256: true, supplierId: true,
      currency: true, amount: true, lineTotal: true, voidedAt: true,
      payableBill: { select: { id: true } }, entries: { select: { id: true }, take: 1 } } })
  if (!receipt) throw new FinanceCashError('not_found')
  if (receipt.voidedAt || receipt.payableBill || receipt.entries.length || receipt.currency !== money.currency
    || !receipt.amount.equals(amount) || (receipt.lineTotal && !receipt.lineTotal.equals(amount))
    || (receipt.supplierId && receipt.supplierId !== supplierId))
    throw new FinanceCashError('conflict')
  return { supplier, amount, receipt }
}

async function inspectAdjustment(tx: Tx, bookId: string, reportingTimezone: string, command: Change) {
  const { billId, date, action } = command
  const bill = await tx.financePayableBill.findFirst({ where: { bookId, id: billId },
    include: { supplier: { select: supplierFields } } })
  if (!bill) throw new FinanceCashError('not_found')
  if (bill.revision !== command.expectedRevision) throw new FinanceCashError('conflict')
  const [current] = await position(tx, bookId, [billId])
  if (!current || current.voidedOn) throw new FinanceCashError('conflict')
  const recordedOn = cashDate(date)
  if (recordedOn < bill.issuedOn || date > cashBusinessDate(new Date(), reportingTimezone))
    throw new FinanceCashError('invalid')
  let account: FinanceCashAccount | null = null
  let original: { id: string; reference: string; recordedOn: Date } | null = null
  let originalEntryId: string | null = null
  let existingDebit: Awaited<ReturnType<typeof choosePayableDebit>> | null = null
  let reversesAllocationId: string | null = null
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
      select: { id: true, amount: true, reference: true, recordedOn: true, creditReversal: { select: { id: true } } },
    })
    if (!credit) throw new FinanceCashError('not_found')
    if (credit.creditReversal) throw new FinanceCashError('conflict')
    if (recordedOn < credit.recordedOn) throw new FinanceCashError('invalid')
    amount = credit.amount
    original = credit
  } else if (action === 'reversal') {
    const payment = await tx.financePayableAdjustment.findFirst({
      where: { bookId, billId, id: command.adjustmentId, kind: 'payment' },
      select: { id: true, amount: true, reference: true, recordedOn: true,
        activeAllocation: { select: { entryId: true } }, existingEntry: { include: payableDebitContext },
        entry: { select: {
        id: true, accountId: true, amount: true, bookedOn: true, reversesId: true, reversedBy: { select: { id: true } },
        matchedLine: { select: { id: true } },
      } } } })
    if (!payment) throw new FinanceCashError('not_found')
    amount = payment.amount
    original = payment
    if (recordedOn < payment.recordedOn) throw new FinanceCashError('invalid')
    if (payment.existingEntry) {
      if (!payment.activeAllocation) throw new FinanceCashError('reversed_entry')
      existingDebit = payment.existingEntry
      account = existingDebit.account
      reversesAllocationId = payment.id
    } else {
      if (!payment.entry) throw new FinanceCashError('not_found')
      account = await loadActiveCashAccount(tx, bookId, payment.entry.accountId)
      if (account.currency !== bill.currency || !payment.entry.amount.equals(amount.negated()))
        throw new FinanceCashError('conflict')
      if (payment.entry.reversesId || payment.entry.reversedBy) throw new FinanceCashError('reversed_entry')
      if (payment.entry.matchedLine) throw new FinanceCashError('matched_entry')
      if (recordedOn < payment.entry.bookedOn) throw new FinanceCashError('invalid')
      originalEntryId = payment.entry.id
    }
  } else {
    amount = new Prisma.Decimal(entryAmount(bill.currency, command.amount))
    // Backdated adjustments also have to fit the balance on each subsequent day.
    const [limit] = await tx.$queryRaw<{ available: Prisma.Decimal }[]>`
      WITH daily AS (
        SELECT recorded_on AS day,
          sum(CASE WHEN kind IN ('reversal', 'credit_reversal') THEN amount ELSE -amount END) AS effect
        FROM finance_payable_adjustments WHERE book_id = ${bookId}::uuid AND bill_id = ${billId}::uuid
        GROUP BY recorded_on
        UNION ALL SELECT ${recordedOn}::date, 0
      ), running AS (
        SELECT day, ${bill.amount} + sum(effect) OVER (ORDER BY day) AS balance FROM daily
      )
      SELECT min(balance) AS available FROM running WHERE day >= ${recordedOn}::date`
    if (!limit || amount.greaterThan(limit.available)) throw new FinanceCashError('conflict')
    if (action === 'payment') {
      if (command.existingEntryId) {
        const { existingEntryId, accountId } = command
        existingDebit = await choosePayableDebit(tx, bill, existingEntryId, accountId, recordedOn, amount)
        account = existingDebit.account
      } else account = await loadActiveCashAccount(tx, bookId, command.accountId)
      if (account.currency !== bill.currency || recordedOn < account.openedOn) throw new FinanceCashError('invalid')
    }
  }
  if (account && !existingDebit) await assertCashPeriodOpen(tx, bookId, account.id, recordedOn)
  const increasesDue = action === 'reversal' || action === 'reverseCredit'
  return { bill, current, amount, kind, account, original, originalEntryId, existingDebit,
    reversesAllocationId, recordedOn,
    resultingDue: increasesDue ? current.due.plus(amount) : current.due.minus(amount) }
}

export async function readFinancePayableProposalReview(tx: Tx, scope: Scope, command: FinancePayableCommand) {
  const book = await tx.financeCashBook.findUnique({
    where: financeBookKeyWhere(await resolveFinanceBookScope(tx, scope)),
    select: { id: true, reportingTimezone: true } })
  if (!book) throw new FinanceCashError('not_found')
  const base = { action: command.action, bookId: book.id, reference: command.reference }
  if (command.action === 'bill') {
    const { supplier, amount, receipt } = await inspectNewBill(tx, book.id, command)
    const sourceReceipt = receipt && { id: receipt.id, label: receipt.label, revision: receipt.revision,
      originalSha256: receiptFileSha256(receipt) }
    const total = amountWithCurrency(command.money.currency, new Prisma.Decimal(amount))
    return FinancePayableProposalReviewSchema.parse({ ...base, supplier, bill: null, sourceReceipt,
      originalAdjustment: null, account: null, date: command.issuedOn, dueOn: command.dueOn, amount: total,
      currentOutstanding: amountWithCurrency(total.currency, new Prisma.Decimal(0)), resultingOutstanding: total,
      cashEffect: null })
  }
  const { bill, current, amount, account, original, resultingDue, existingDebit } =
    await inspectAdjustment(tx, book.id, book.reportingTimezone, command)
  const money = (value: Prisma.Decimal) => amountWithCurrency(bill.currency, value)
  const originalAdjustment = original && { id: original.id, reference: original.reference,
    date: dayString(original.recordedOn) }
  return FinancePayableProposalReviewSchema.parse({
    ...base, supplier: bill.supplier, bill: { id: bill.id, reference: bill.reference, revision: bill.revision },
    date: command.date, dueOn: dayString(bill.dueOn), amount: money(amount),
    currentOutstanding: money(current.due), resultingOutstanding: money(resultingDue),
    originalAdjustment,
    account: account && { id: account.id, name: account.name }, sourceReceipt: null,
    cashEffect: account && !existingDebit ? money(command.action === 'payment' ? amount.negated() : amount) : null,
    ...(existingDebit && { existingDebit: payableDebitFacts(existingDebit) }),
  })
}

async function apply(tx: Tx, bookId: string, reportingTimezone: string, command: FinancePayableCommand,
  { key, actorId }: Operation): Promise<PayableEffect> {
  if (command.action === 'bill') {
    const { supplierId, reference, issuedOn, dueOn, money, sourceReceiptId } = command
    const { amount } = await inspectNewBill(tx, bookId, command)
    const bill = await tx.financePayableBill.create({ data: { bookId, supplierId, reference, sourceReceiptId,
      issuedOn: cashDate(issuedOn), dueOn: cashDate(dueOn), currency: money.currency, amount },
      select: { id: true, revision: true } })
    return { billId: bill.id, revision: bill.revision, adjustmentId: null, entryId: null }
  }
  const { billId, date, reference, action } = command
  const { bill, amount, kind, recordedOn, original, originalEntryId, existingDebit, reversesAllocationId } =
    await inspectAdjustment(tx, bookId, reportingTimezone, command)
  let entryId: string | null = null
  if (originalEntryId) {
    entryId = await reverseCashEntry(tx, bookId, { entryId: originalEntryId, date, description: reference },
      key, { allowPayable: true })
  } else if (action === 'payment' && !existingDebit) {
    entryId = await postToCashAccount(tx, bookId, { action: 'entry', accountId: command.accountId, date,
      amount: amountWithCurrency(bill.currency, amount.negated()).amount, description: reference, receiptId: null,
      supplierId: bill.supplierId }, key)
  }
  const reversesCreditId = action === 'reverseCredit' ? original?.id : null
  const existingEntryId = action === 'payment' ? existingDebit?.id : undefined
  const revision = bill.revision + 1
  const adjustment = await tx.financePayableAdjustment.create({ data: { bookId, billId, kind, reference, recordedOn,
    entryId, reversesCreditId, existingEntryId, reversesAllocationId,
    amount, revision, operationKey: key, operationActorId: actorId }, select: { id: true } })
  if (existingEntryId) await tx.financePayableAllocation.create({ data: {
    bookId, billId, entryId: existingEntryId, adjustmentId: adjustment.id,
  } })
  if (reversesAllocationId && existingDebit) await tx.financePayableAllocation.delete({
    where: { bookId_entryId: { bookId, entryId: existingDebit.id } },
  })
  await tx.financePayableBill.update({ where: { id: billId }, data: { revision: { increment: 1 } } })
  return { billId, revision, adjustmentId: adjustment.id, entryId: entryId ?? existingEntryId ?? null }
}

export async function saveFinancePayable(db: PrismaClient, actor: AuthorizedActionContext, key: string,
  command: FinancePayableCommand, approval?: PayableApproval, entityRef?: FinanceEntityRef) {
  // Every supplier bill change moves what the team owes (finance-intents): the person records it.
  if (pairedFinanceCredentialId(actor)) throw new FinanceNativeAccessError('person_required')
  const access = await prepareFinanceNativeAccess(db, actor, { resourceType: 'finance_cash', action: 'create' })
  const { organizationId, teamId, sponsorUserId } = access
  const sourceAccess = (command.action === 'bill' && command.sourceReceiptId
    || command.action === 'payment' && command.existingEntryId)
    ? await prepareFinanceNativeAccess(db, actor, { resourceType: 'finance_cash', action: 'view' }) : undefined
  const inputHash = createHash('sha256').update(JSON.stringify(['payables', command])).digest('hex')
  try {
    return await db.$transaction(async tx => {
      await lockFinancePayableBook(tx, { organizationId, teamId })
      await access.lockForCommit(tx)
      await sourceAccess?.lockForCommit(tx)
      const { actor: writer } = await access.consume(tx)
      await sourceAccess?.consume(tx)
      const actorId = writer.actorId
      const scope = await financeBookScope(tx, access, entityRef?.entityId ?? entityRef?.entityKey)
      const book = await tx.financeCashBook.findUnique({ where: financeBookKeyWhere(scope),
        select: { id: true, reportingTimezone: true } })
      if (!book) throw new FinanceCashError('not_found')
      const bookId = book.id
      const existing = await tx.financeCashMutation.findUnique({ where: { bookId_key: { bookId, key } },
        include: { payableAdjustment: { select: { operationActorId: true } } } })
      const recordedActor = existing?.payableAdjustment?.operationActorId
      if (existing && (existing.inputHash !== inputHash || existing.actorId !== sponsorUserId
        || (recordedActor && recordedActor !== actorId))) throw new FinanceCashError('conflict')
      await approval?.check(tx, Boolean(existing))
      let resultId = existing?.resultId
      if (!resultId) {
        const effect = await apply(tx, bookId, book.reportingTimezone, command, { key, actorId })
        resultId = effect.billId
        const { supplierId } = await tx.financePayableBill.findFirstOrThrow({ where: { bookId, id: resultId },
          select: { supplierId: true } })
        await recordCashMutation(tx, { bookId, key, actorId: sponsorUserId, inputHash, resultId },
          'payable.' + command.action, { kind: 'bill', id: resultId, supplierId })
        await approval?.complete(tx, { key, actorId, ...effect })
      }
      await access.consume(tx)
      await sourceAccess?.consume(tx)
      return { key, resultId }
    }, { timeout: 30000 })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
      throw new FinanceCashError('conflict')
    throw error
  } finally {
    await access.recheckDelivery(db)
    await sourceAccess?.recheckDelivery(db)
  }
}
