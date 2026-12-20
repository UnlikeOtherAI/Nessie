import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { FinanceCashQuerySchema } from '@nessie/schemas/finance-cash'
import { FinanceCashExportPayableSchema } from '@nessie/schemas/finance-cash-reports'
import type { FinancePayableCommand } from '@nessie/schemas/finance-payables'
import { readFinanceCash, saveFinanceCash } from '../src/services/finance-cash/service.js'
import { readCashReceipt, readCashReceiptOriginal } from '../src/services/finance-cash/receipts.js'
import { cashBook, dbTest } from './finance-cash-book.fixture.js'
import { readCashReceiptMatches } from '../src/services/finance-cash/receipt-matching.js'
import { lockFinancePayableBook, readCashReportPayables, readFinancePayables,
  readFinancePayableProposalReview, saveFinancePayable } from '../src/services/finance-payables/service.js'
import { readUnpaidBills } from '../src/services/finance-payables/unpaid-bills.js'
import { createPolicyRule, updatePolicyRule } from '../src/services/policy-rules.js'
import { admitLocalFinanceHuman } from './finance-authority.fixture.js'
import { waitForNativeBlockers } from './finance-native-race-barrier.fixture.js'

const account = { action: 'account', name: 'Till', date: '2026-01-01', opening: { amount: '50', currency: 'GBP' } } as const
const date = '2026-01-02'
const money = { amount: '10.50', currency: 'GBP' } as const
const original = Buffer.from('%PDF-1.4\noriginal received')

async function supplierBill(t: TestContext) {
  const fixture = await cashBook(t)
  const { db, actor, write: cash } = fixture
  const write = (command: FinancePayableCommand, key = randomUUID()) => saveFinancePayable(db, actor, key, command)
  const supplierId = (await cash({ action: 'supplier', name: 'Paper shop', reference: 'SUP-5' })).resultId
  const receiptId = (await cash({ action: 'receipt', label: 'Paper bill', supplierId, date, money,
    filename: 'paper.pdf', mime: 'application/pdf', original: original.toString('base64') })).resultId
  const bill = { action: 'bill', supplierId, reference: 'B1', issuedOn: date, dueOn: '2026-02-02',
    money, sourceReceiptId: receiptId } as const
  const billId = (await write(bill)).resultId
  return { ...fixture, cash, write, bill, billId, receiptId, supplierId }
}

dbTest('supplier bill originals respect team boundaries and recheck permission at commit and replay', async t => {
  const { db, actor, user, teamActor, scope, cash, write, receiptFiles, bill, billId, receiptId, supplierId }
    = await supplierBill(t)
  const { teamId, organizationId } = scope
  const other = await teamActor()
  const viewer = await db.user.create({ data: { superAdmin: true } })
  await db.organizationMember.create({ data: { organizationId, userId: viewer.id, role: 'member' } })
  await db.teamMember.create({ data: { teamId, userId: viewer.id } })
  const viewerRules = new Map<string, string>()
  for (const action of ['view', 'create'] as const) {
    const rule = await createPolicyRule(db, { organizationId, scope: 'team', scopeId: teamId, action,
      resourceType: 'finance_cash', effect: action === 'view' ? 'allow' : 'deny', createdBy: user.id,
      bindings: [{ actorType: 'user', actorId: viewer.id }] })
    viewerRules.set(action, rule.id)
  }
  const observer = await admitLocalFinanceHuman(db, AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: viewer.id }, tenant: { organizationId, teamId },
    actionContext: { requestId: randomUUID() },
  }))
  const accountId = (await cash(account)).resultId
  await saveFinanceCash(db, other, randomUUID(), account)
  await assert.rejects(write(bill), { code: 'conflict' })
  await assert.rejects(write({ ...bill, reference: 'B1 again' }), { code: 'conflict' })
  await assert.rejects(saveFinancePayable(db, other, randomUUID(), bill), { code: 'not_found' })
  await assert.rejects(saveFinancePayable(db, observer, randomUUID(), bill), { reason: 'policy_denied' })
  assert.equal((await readFinancePayables(db, observer, { supplierId, billId, page: 1 })).write, false)
  assert.deepEqual((await readUnpaidBills(db, other, { page: 1 })).balances, [])
  assert.deepEqual((await readUnpaidBills(db, observer, { page: 1 })).bills.map(row => row.id), [billId])
  await assert.rejects(readFinancePayables(db, other, { supplierId, billId, page: 1 }), { code: 'not_found' })
  await assert.rejects(cash({ action: 'postReceipt', receiptId, expectedRevision: 1, accountId, date }), { code: 'conflict' })
  const evidenceFile = await readCashReceiptOriginal(db, scope, receiptId, receiptFiles.files)
  assert.deepEqual(Buffer.from(evidenceFile.original), original)
  const evidence = await readCashReceipt(db, scope, receiptId, 1, { write: true })
  assert.deepEqual(evidence.payableBill, { id: billId, supplierId })
  const receipts = await readFinanceCash(db, actor, FinanceCashQuerySchema.parse({ area: 'receipts' }))
  assert.deepEqual(receipts.rows.find(row => row.id === receiptId)?.payableBill, { id: billId, supplierId })
  const book = await db.financeCashBook.findUniqueOrThrow({
    where: { organizationId_teamId_entityKey: { ...scope, entityKey: 'default' } },
  })
  const permission = (action: 'view' | 'create', effect: 'allow' | 'deny') =>
    updatePolicyRule(db, viewerRules.get(action)!, organizationId, { effect })
  await permission('view', 'deny')
  await assert.rejects(readUnpaidBills(db, observer, { page: 1 }), { reason: 'policy_denied' })
  await permission('create', 'allow')
  const writeAsClerk = (command: FinancePayableCommand, operationKey = randomUUID()) =>
    saveFinancePayable(db, observer, operationKey, command)
  const source = (await cash({ action: 'receipt', label: 'Second original', date, money,
    filename: 'second.pdf', mime: 'application/pdf',
    original: Buffer.from('%PDF-1.4\nsecond original').toString('base64') })).resultId
  const evidenceBill = { ...bill, sourceReceiptId: source, reference: 'Receipt-backed bill' }
  await writeAsClerk({ ...evidenceBill, reference: 'Independent bill', sourceReceiptId: undefined })
  await assert.rejects(writeAsClerk(evidenceBill), { reason: 'policy_denied' })
  await assert.rejects(writeAsClerk({ ...evidenceBill, sourceReceiptId: randomUUID() }), { reason: 'policy_denied' })

  await permission('view', 'allow')
  const holding = Promise.withResolvers<number>()
  const release = Promise.withResolvers<void>()
  const holder = db.$transaction(async tx => {
    await lockFinancePayableBook(tx, scope)
    holding.resolve((await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`)[0]!.pid)
    await release.promise
  }, { timeout: 15000 })
  try {
    const pid = await Promise.race([holding.promise, holder.then(() => { throw new Error('Book lock was lost') })])
    const attempt = writeAsClerk(evidenceBill)
    void attempt.catch(() => {})
    await waitForNativeBlockers(db, pid, 1)
    await permission('view', 'deny')
    release.resolve()
    await assert.rejects(attempt, { reason: 'policy_denied' })
  } finally {
    release.resolve()
    await holder
  }
  assert.equal(await db.financePayableBill.count({ where: { bookId: book.id, sourceReceiptId: source } }), 0)
  await permission('view', 'allow')
  const evidenceKey = randomUUID()
  await writeAsClerk(evidenceBill, evidenceKey)
  await permission('view', 'deny')
  await assert.rejects(writeAsClerk(evidenceBill, evidenceKey), { reason: 'policy_denied' })
})

async function billLedger(t: TestContext) {
  const fixture = await supplierBill(t)
  const { db, actor, cash, write, bill, billId, supplierId } = fixture
  const accountId = (await cash(account)).resultId
  const read = () => readFinancePayables(db, actor, { supplierId, billId, page: 1 })
  const detail = async () => (await read()).selectedBill!
  const cashBalance = async () => (await readFinanceCash(db, actor, FinanceCashQuerySchema.parse({ area: 'accounts' })))
    .rows.find(row => row.id === accountId)?.amount
  await write({ ...bill, reference: 'B2', money: { amount: '1', currency: 'KWD' }, sourceReceiptId: undefined })
  const payment = { action: 'payment', billId, expectedRevision: 2, reference: 'P1', amount: '3.10', accountId, date } as const
  const credit = () => write({ action: 'credit', billId, expectedRevision: 1, reference: 'C1', amount: '2.25', date })
  return { ...fixture, read, detail, cashBalance, accountId, credit, payment }
}

async function paidLedger(t: TestContext) {
  const ledger = await billLedger(t)
  await ledger.credit()
  await ledger.write(ledger.payment)
  const item = (await ledger.detail()).adjustments.find(row => row.kind === 'payment')!
  const reverse = { action: 'reversal', billId: ledger.billId, adjustmentId: item.id, expectedRevision: 3,
    reference: 'Correction', date: '2026-01-03' } as const
  const book = await ledger.db.financeCashBook.findUniqueOrThrow({
    where: { organizationId_teamId_entityKey: { ...ledger.scope, entityKey: 'default' } },
  })
  const closeJanuary = () => {
    const statement = Buffer.from('date,reference,description,amount\n')
    return ledger.db.financeCashStatement.create({ data: { bookId: book.id, accountId: ledger.accountId,
      contentHash: createHash('sha256').update(statement).digest('hex'), closingAmount: '50',
      endOn: new Date('2026-01-31'), closed: true, importedBy: ledger.user.id, original: statement, filename: 'january.csv' } })
  }
  const postExpense = () => ledger.cash({ action: 'entry', accountId: ledger.accountId, supplierId: ledger.supplierId,
    receiptId: null, description: 'Stationery', date: '2026-02-02', amount: '-10.50' })
  return { ...ledger, item, reverse, book, closeJanuary, postExpense }
}

dbTest('supplier payments preserve the quoted cash effect and settle only once', async t => {
  const { db, user, actor, scope, write, cash, billId, supplierId, read, detail, cashBalance, payment, credit }
    = await billLedger(t)
  assert.equal((await detail()).due.amount, '10.50')
  assert.equal(await cashBalance(), '50.00')
  await credit()
  assert.equal((await detail()).due.amount, '8.25')
  assert.equal(await cashBalance(), '50.00')
  const paymentReview = await readFinancePayableProposalReview(db, scope, payment)
  assert.deepEqual(paymentReview.currentOutstanding, { currency: 'GBP', amount: '8.25' })
  assert.deepEqual(paymentReview.resultingOutstanding, { currency: 'GBP', amount: '5.15' })
  assert.deepEqual(paymentReview.cashEffect, { currency: 'GBP', amount: '-3.10' })
  const key = randomUUID()
  const [paid, repeated] = await Promise.all([write(payment, key), write(payment, key)])
  assert.deepEqual(paid, repeated)
  await assert.rejects(write({ ...payment, reference: 'P2' }), { code: 'conflict' })
  await assert.rejects(write({ ...payment, expectedRevision: 3 }), { code: 'conflict' })
  await assert.rejects(write({ ...payment, expectedRevision: 3, reference: 'Too high', amount: '5.16' }), { code: 'conflict' })
  const failedKey = randomUUID()
  await assert.rejects(saveFinancePayable(db, actor, failedKey,
    { ...payment, expectedRevision: 3, reference: 'Operation receipt rejected', amount: '1.00' }, {
      async check(_tx, replaying) { assert.equal(replaying, false) },
      async complete(_tx, effect) {
        assert.equal(effect.key, failedKey)
        assert.equal(effect.billId, billId)
        assert.equal(effect.actorId, user.id)
        assert.ok(effect.adjustmentId)
        assert.ok(effect.entryId)
        throw Error('Completion rejected')
      },
    }), /Completion rejected/)
  assert.equal(await cashBalance(), '46.90')
  const settledPage = await read()
  const settled = settledPage.selectedBill!
  assert.equal(settled.due.amount, '5.15')
  assert.deepEqual(settledPage.balances, [{ currency: 'GBP', amount: '5.15' }, { currency: 'KWD', amount: '1.000' }])
  assert.deepEqual((await readUnpaidBills(db, actor, { page: 1 })).balances, settledPage.balances)
  const item = settled.adjustments.find(row => row.kind === 'payment')!
  assert.ok(item.entryId)
  assert.deepEqual(item.operation, { key, actorId: user.id })
  await assert.rejects(cash({ action: 'reverseEntry', entryId: item.entryId, date, description: 'Cash reversal' }),
    { code: 'conflict' })
  const paymentReceipt = (await cash({ action: 'receipt', label: 'Card receipt', date, supplierId,
    money: { currency: 'GBP', amount: '3.10' }, filename: 'card.pdf', mime: 'application/pdf',
    original: Buffer.from('%PDF-1.4\ncard receipt').toString('base64') })).resultId
  assert.deepEqual((await readCashReceiptMatches(db, scope, 'receipt', paymentReceipt, 1)).candidates, [])
  await assert.rejects(cash({ action: 'matchReceipt', receiptId: paymentReceipt, entryId: item.entryId,
    expectedRevision: 1 }))
  const otherUser = await db.user.create({ data: {} })
  await assert.rejects(db.financePayableAdjustment.update({ where: { id: item.id },
    data: { operationActorId: otherUser.id } }), /Finance payable adjustments are immutable/)
})

dbTest('supplier payment reversals respect archived accounts, closed periods and receipt matches', async t => {
  const { db, accountId, cash, write, cashBalance, detail, reverse, book, billId, supplierId, receiptId,
    scope, payment, closeJanuary, postExpense } = await paidLedger(t)
  await cash({ action: 'archiveAccount', accountId })
  await assert.rejects(write(reverse), { code: 'account_archived' })
  await cash({ action: 'reactivateAccount', accountId })
  await write(reverse)
  assert.equal(await cashBalance(), '50.00')
  const reversed = await detail()
  assert.equal(reversed.due.amount, '8.25')
  assert.deepEqual(reversed.adjustments.map(row => row.kind), ['reversal', 'payment', 'credit'])
  await assert.rejects(write({ ...reverse, expectedRevision: 4 }), { code: 'reversed_entry' })
  const exportRows = await db.$transaction(tx => readCashReportPayables(tx, book.id, date))
  const exported = exportRows.find(row => row.id === billId)
  assert.equal(exported?.supplierId, supplierId)
  assert.equal(exported?.outstanding, '5.15')
  await assert.rejects(write({ action: 'credit', billId, expectedRevision: 4, reference: 'Historical excess',
    amount: '6.00', date }), { code: 'conflict' })
  await closeJanuary()
  await assert.rejects(write({ ...payment, expectedRevision: 4, reference: 'P2' }), { code: 'closed_period' })
  assert.equal(await cashBalance(), '50.00')
  assert.equal((await detail()).due.amount, '8.25')
  const candidateExpense = (await postExpense()).resultId
  assert.deepEqual((await readCashReceiptMatches(db, scope, 'entry', candidateExpense, 1)).candidates, [])
  await assert.rejects(cash({ action: 'matchReceipt', receiptId, entryId: candidateExpense, expectedRevision: 1 }))
})

dbTest('voided supplier bills preserve originals and report exact balances at each cutoff', async t => {
  const { db, scope, write, cashBalance, read, detail, reverse, book, billId, receiptId, receiptFiles, item,
    payment, closeJanuary, postExpense } = await paidLedger(t)
  await write(reverse)
  await closeJanuary()
  await postExpense()
  const voidBill = { action: 'voidBill', billId, expectedRevision: 4, date: '2026-02-04',
    reference: 'Duplicate bill' } as const
  assert.equal((await detail()).canVoid, false)
  await assert.rejects(write(voidBill), { code: 'conflict' })
  const creditAdjustment = (await detail()).adjustments.find(row => row.kind === 'credit')!
  assert.equal(creditAdjustment.canReverse, true)
  const reverseCredit = { action: 'reverseCredit', billId, expectedRevision: 4, adjustmentId: creditAdjustment.id,
    date: '2026-02-03', reference: 'Credit entered by mistake' } as const
  await assert.rejects(write({ ...reverseCredit, date: '2026-01-01' }), { code: 'invalid' })
  await assert.rejects(write({ ...reverseCredit, adjustmentId: item.id }), { code: 'not_found' })
  const reverseKey = randomUUID()
  const reversal = await write(reverseCredit, reverseKey)
  assert.deepEqual(await write(reverseCredit, reverseKey), reversal)
  await assert.rejects(write({ ...reverseCredit, expectedRevision: 5 }), { code: 'conflict' })
  const corrected = await detail()
  assert.equal(corrected.due.amount, '10.50')
  assert.equal(corrected.canVoid, true)
  assert.equal(corrected.adjustments[0]?.reversesReference, 'C1')
  assert.equal(corrected.adjustments[0]?.entryId, null)
  assert.equal(corrected.adjustments.find(row => row.id === creditAdjustment.id)?.canReverse, false)
  await assert.rejects(write({ ...voidBill, expectedRevision: 5, date: '2026-02-02' }), { code: 'invalid' })
  const voidKey = randomUUID()
  const voided = await write({ ...voidBill, expectedRevision: 5 }, voidKey)
  assert.deepEqual(await write({ ...voidBill, expectedRevision: 5 }, voidKey), voided)
  const voidedPage = await read()
  const voidedBill = voidedPage.selectedBill!
  assert.equal(voidedBill.voidedOn, voidBill.date)
  assert.equal(voidedBill.due.amount, '0.00')
  assert.equal(voidedBill.total.amount, '10.50')
  assert.equal(voidedBill.sourceReceiptId, receiptId)
  assert.equal(voidedBill.canVoid, false)
  assert.equal(voidedBill.adjustments[0]?.kind, 'void')
  assert.deepEqual(voidedPage.balances, [{ currency: 'KWD', amount: '1.000' }])
  assert.equal(await cashBalance(), '39.50')
  const voidedEvidence = await readCashReceiptOriginal(db, scope, receiptId, receiptFiles.files)
  assert.deepEqual(voidedEvidence.original, original)
  await assert.rejects(write({ ...payment, expectedRevision: 6, reference: 'After void', date: '2026-02-05' }),
    { code: 'conflict' })
  const exportedBill = (until: string) => db.$transaction(async tx =>
    (await readCashReportPayables(tx, book.id, until)).find(row => row.id === billId)!)
  assert.equal((await exportedBill('2026-02-02')).outstanding, '8.25')
  const beforeVoid = await exportedBill('2026-02-03')
  assert.equal(beforeVoid.outstanding, '10.50')
  assert.equal(beforeVoid.voidedOn, undefined)
  const afterVoid = await exportedBill('2026-02-04')
  assert.equal(afterVoid.amount, '10.50')
  assert.equal(afterVoid.outstanding, '0.00')
  assert.equal(FinanceCashExportPayableSchema.parse(afterVoid).voidedOn, voidBill.date)
})

dbTest('unpaid bills filter by inclusive due date before paging and total the current balance per currency', async t => {
  const { db, actor, scope } = await cashBook(t, ['view'])
  const { id: bookId } = await db.financeCashBook.create({ data: scope })
  const supplierId = randomUUID(), other = randomUUID()
  await db.financeCashSupplier.createMany({ data: [
    { bookId, id: supplierId, name: 'Paper shop', reference: 'SUP-5' },
    { bookId, id: other, name: 'Ink shop', reference: 'INK' },
  ] })
  const issuedOn = new Date(date), dueOn = new Date('2026-02-02')
  const base = { bookId, issuedOn, dueOn, amount: '10.50', currency: 'GBP', supplierId }
  const billId = randomUUID(), voided = randomUUID(), settled = randomUUID()
  await db.financePayableBill.createMany({ data: [
    { ...base, id: billId, reference: 'Partial', revision: 2 },
    { ...base, reference: 'Dinar bill', amount: '1', currency: 'KWD' },
    { ...base, id: voided, reference: 'Cancelled', revision: 2 },
    { ...base, id: settled, reference: 'Settled', revision: 2 },
    ...Array.from({ length: 25 }, (_, index) => ({ ...base, supplierId: other, reference: 'Later ' + index,
      dueOn: new Date('2026-02-03'), currency: 'KWD', amount: '1.001' })),
  ] })
  const adjustment = { bookId, recordedOn: new Date('2026-02-10'), revision: 2 }
  await db.financePayableAdjustment.createMany({ data: [
    { ...adjustment, billId, kind: 'credit', amount: '5.35', reference: 'Credit' },
    { ...adjustment, billId: settled, kind: 'credit', amount: '10.50', reference: 'Full credit' },
    { ...adjustment, billId: voided, kind: 'void', amount: '10.50', reference: 'Duplicate' },
  ] })
  const first = await readUnpaidBills(db, actor, { page: 1 })
  assert.equal(first.count, 27)
  assert.equal(first.bills.length, 25)
  assert.equal(first.bills[0]?.dueOn, '2026-02-02')
  assert.deepEqual(first.balances, [{ currency: 'GBP', amount: '5.15' }, { currency: 'KWD', amount: '26.025' }])
  const last = await readUnpaidBills(db, actor, { page: 100 })
  assert.equal(last.page, 2)
  assert.deepEqual(last.balances, first.balances)
  const rows = [...first.bills, ...last.bills]
  assert.equal(new Set(rows.map(row => row.id)).size, 27)
  assert.deepEqual(rows.map(row => row.dueOn + row.id), rows.map(row => row.dueOn + row.id).sort())
  assert.ok(rows.some(row => row.id === billId && row.supplierId === supplierId && row.due.amount === '5.15'))
  assert.ok(rows.some(row => row.supplierId === other && row.supplierName === 'Ink shop'))
  assert.ok(rows.every(row => row.id !== voided && row.id !== settled))
  const day = await readUnpaidBills(db, actor, { since: '2026-02-03', until: '2026-02-03', page: 1 })
  assert.equal(day.count, 25)
  assert.deepEqual(day.balances, [{ currency: 'KWD', amount: '25.025' }])
  const empty = await readUnpaidBills(db, actor, { until: '2026-02-01', page: 1 })
  assert.deepEqual(empty.bills, [])
  assert.deepEqual(empty.balances, [])
})
