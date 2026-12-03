import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { cashDate } from '@nessie/schemas/finance-cash'
import type { GeneralLedgerCommand, GeneralLedgerLine } from '@nessie/schemas/finance-general-ledger'
import { saveFinanceCash } from '../src/services/finance-cash/service.js'
import { readGeneralLedgerCloseReview, readGeneralLedgerHistory, readGeneralLedgerJournal }
  from '../src/services/finance-general-ledger/read.js'
import { readGeneralLedgerProposalReview } from '../src/services/finance-general-ledger/proposal-review.js'
import { readGeneralLedgerReport } from '../src/services/finance-general-ledger/report.js'
import { readGeneralLedgerSources } from '../src/services/finance-general-ledger/sources.js'
import { saveGeneralLedger } from '../src/services/finance-general-ledger/write.js'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { seedLedgerAccounts } from './finance-ledger-accounts.fixture.js'
import { admitLocalFinanceHuman } from './finance-authority.fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const balanced = (debit: string, credit: string, amount: string): GeneralLedgerLine[] =>
  [{ accountId: debit, side: 'debit', amount }, { accountId: credit, side: 'credit', amount }]

async function ledgerWorld(t: test.TestContext) {
  const db = new PrismaClient()
  t.after(() => db.$disconnect())
  const user = await db.user.create({ data: { superAdmin: true } })
  const org = await db.organization.create({ data: {} })
  const project = await db.project.create({ data: { organizationId: org.id, name: 'General ledger check' } })
  await db.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'member' } })
  const teamActor = async () => {
    const team = await db.team.create({ data: { projectId: project.id } })
    await db.teamMember.create({ data: { teamId: team.id, userId: user.id } })
    for (const action of ['view', 'create', 'link'] as const) await createPolicyRule(db, {
      organizationId: org.id, scope: 'team', scopeId: team.id, action, resourceType: 'finance_cash',
      effect: 'allow', createdBy: user.id, bindings: [{ actorType: 'user', actorId: user.id }],
    })
    for (const resourceType of ['finance_invoice', 'finance_credit', 'finance_settlement'] as const)
      await createPolicyRule(db, { organizationId: org.id, scope: 'team', scopeId: team.id, action: 'view', resourceType,
        effect: 'allow', createdBy: user.id, bindings: [{ actorType: 'user', actorId: user.id }] })
    const scope = { organizationId: org.id, teamId: team.id }
    const actor = await admitLocalFinanceHuman(db, AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: user.id }, tenant: scope, actionContext: { requestId: randomUUID() },
    }))
    return { scope, actor }
  }
  const { scope, actor } = await teamActor()
  const write = (command: GeneralLedgerCommand, key = randomUUID()) => saveGeneralLedger(db, actor, { key, command })
  const report = (from: string, until: string, throughSequence?: string) => db.$transaction(tx =>
    readGeneralLedgerReport(tx, scope, { from, until, throughSequence }), { isolationLevel: 'RepeatableRead' })
  assert.equal(await report('2026-01-01', '2026-01-31'), null)
  await write({ action: 'setup', opensOn: '2026-01-01', currency: 'GBP' })
  const { bank, receivable, payable, equity, income, expense } = await seedLedgerAccounts(db, scope, user.id, {
    bank: { code: '100', name: 'Bank', kind: 'asset' },
    receivable: { code: '120', name: 'Receivables', kind: 'asset' },
    payable: { code: '200', name: 'Payables', kind: 'liability' },
    equity: { code: '300', name: 'Capital', kind: 'equity' },
    income: { code: '400', name: 'Sales', kind: 'income' },
    expense: { code: '500', name: 'Services', kind: 'expense' },
  })
  return { db, user, teamActor, scope, actor, write, report, bank, receivable, payable, equity, income, expense }
}

dbTest('journal cutoffs, reversals and source payments reconcile to the statements', async t => {
  const { db, user, teamActor, scope, actor, write, report, bank, receivable, payable, equity, income, expense } = await ledgerWorld(t)
  const other = await teamActor()
  await saveGeneralLedger(db, other.actor, { key: randomUUID(), command: { action: 'setup', opensOn: '2026-01-01', currency: 'GBP' } })
  await write({ action: 'post', kind: 'opening', date: '2026-01-01', memo: 'Opening equity',
    lines: balanced(bank, equity, '1000.00') })
  const accrualCommand = { action: 'post', kind: 'accrual', date: '2026-01-31', memo: 'January services',
    lines: balanced(expense, payable, '60.00') } as const
  const key = randomUUID()
  const [accrual, replay] = await Promise.all([write(accrualCommand, key), write(accrualCommand, key)])
  assert.deepEqual(accrual, replay)
  await assert.rejects(write({ ...accrualCommand, memo: 'Conflicting retry' }, key), { reason: 'conflict' })
  await assert.rejects(write({ ...accrualCommand, lines: [accrualCommand.lines[0]!,
    { accountId: payable, side: 'credit', amount: '59.99' }] }), { reason: 'unbalanced' })
  const closeReview = () => db.$transaction(tx => readGeneralLedgerCloseReview(tx, scope, '2026-01-31'))
  const priorReview = await closeReview()
  const cashAccount = await saveFinanceCash(db, actor, randomUUID(), { action: 'account', name: 'US bank', date: '2026-01-01',
    opening: { amount: '0', currency: 'USD' } })
  const lateCash = await saveFinanceCash(db, actor, randomUUID(), { action: 'entry', accountId: cashAccount.resultId,
    date: '2026-01-30', description: 'January paper invoice arrived later', amount: '-25', supplierId: null, receiptId: null })
  const close = { action: 'close', date: '2026-01-31', memo: 'Review complete', expectedThroughSequence: accrual.sequence,
    expectedSourceCoverage: priorReview.hash } as const
  await assert.rejects(write(close), { reason: 'conflict' })
  const updatedReview = await closeReview()
  assert.equal(updatedReview.pending, 1)
  assert.notEqual(updatedReview.hash, priorReview.hash)
  const actualClose = { ...close, expectedSourceCoverage: updatedReview.hash }
  const preview = await db.$transaction(tx => readGeneralLedgerProposalReview(tx, scope, actualClose))
  assert.equal(preview.closeCoverage?.pending, 1)
  const closed = await write(actualClose)
  const savedClose = await db.$transaction(tx =>
    readGeneralLedgerHistory(tx, scope, { throughSequence: closed.sequence }, true))
  assert.deepEqual(savedClose.rows[0]?.closeCoverage, preview.closeCoverage)
  const otherCashScope = await db.$transaction(tx => readGeneralLedgerCloseReview(tx, other.scope, '2026-01-31'))
  assert.equal(otherCashScope.pending, 0)
  await assert.rejects(write(accrualCommand), { reason: 'closed' })
  await assert.rejects(write({ action: 'reverse', journalId: accrual.id, date: '2026-01-31', memo: 'Too early' }), { reason: 'closed' })
  const reversal = await write({ action: 'reverse', journalId: accrual.id, date: '2026-02-02', memo: 'Accrual reversal' })
  await assert.rejects(write({ action: 'reverse', journalId: accrual.id, date: '2026-02-03', memo: 'Duplicate' }), { reason: 'conflict' })
  await write({ action: 'post', kind: 'manual', date: '2026-02-01', memo: 'February sale',
    lines: balanced(receivable, income, '200.00') })
  const cash = await saveFinanceCash(db, actor, randomUUID(), { action: 'entry', accountId: cashAccount.resultId,
    date: '2026-02-02', description: 'Foreign services', amount: '-24.65', supplierId: null, receiptId: null })
  const selectedCashBook = await db.financeCashBook.findUniqueOrThrow({ where: { organizationId_teamId: scope } })
  const rate = await db.financeExchangeRate.create({ data: { bookId: selectedCashBook.id, fromCurrency: 'USD',
    toCurrency: 'GBP', effectiveOn: cashDate('2026-02-02'), rate: '0.8', source: 'Bank rate', revision: 1 } })
  const source = { kind: 'cash_entry', id: cash.resultId } as const
  const external = { action: 'post', kind: 'manual', date: '2026-02-02', memo: 'Foreign services',
    lines: balanced(expense, bank, '19.72'), source: { primary: source, rateId: rate.id } } as const
  await assert.rejects(write({ ...external, source: { primary: source } }), { reason: 'unmapped' })
  const sourceJournal = await write(external)
  await assert.rejects(write(external), { reason: 'conflict' })
  const sources = await db.$transaction(tx => readGeneralLedgerSources(tx, scope, 'cash_entry'))
  assert.equal(sources.rows.find(row => row.ref.id === source.id)?.journalId, sourceJournal.id)
  assert.equal(sources.rows.find(row => row.ref.id === source.id)?.rate?.id, rate.id)
  assert.equal(sources.rows.find(row => row.ref.id === source.id)?.postedBySequence, true)
  const historicalSources = await db.$transaction(tx => readGeneralLedgerSources(tx, scope, 'cash_entry', undefined, {
    from: '2026-02-01', until: '2026-02-28', throughSequence: closed.sequence,
  }))
  assert.equal(historicalSources.rows.find(row => row.ref.id === source.id)?.postedBySequence, false)
  assert.equal((await db.$transaction(tx => readGeneralLedgerSources(tx, scope, 'cash_entry', undefined, {
    from: '2026-01-01', until: '2026-01-31',
  }))).rows.length, 1)
  const supplier = await saveFinanceCash(db, actor, randomUUID(), { action: 'supplier', name: 'Supplier',
    reference: 'Original supplier observation' })
  const bill = await db.financePayableBill.create({ data: {
    bookId: selectedCashBook.id, supplierId: supplier.resultId, reference: 'BILL-1', currency: 'USD',
    amount: '24.65', issuedOn: cashDate('2026-02-01'), dueOn: cashDate('2026-02-28'),
  } })
  const payment = await db.financePayableAdjustment.create({ data: { bookId: selectedCashBook.id, billId: bill.id,
    revision: 2, kind: 'payment', reference: 'PAY-1', amount: '24.65', recordedOn: cashDate('2026-02-02'),
    entryId: cash.resultId,
  } })
  assert.equal((await db.$transaction(tx => readGeneralLedgerSources(tx, scope, 'payable_adjustment')))
    .rows.find(row => row.ref.id === payment.id)?.journalId, sourceJournal.id)
  await assert.rejects(write({ ...external, source: { primary: { kind: 'payable_adjustment', id: payment.id },
    rateId: rate.id } }), { reason: 'conflict' })
  const old = await report('2026-01-01', '2026-02-28', closed.sequence)
  assert.deepEqual(old?.trialBalance, { debit: '1060.00', credit: '1060.00' })
  assert.deepEqual(old?.profitAndLoss, { income: '0.00', expense: '60.00', net: '-60.00' })
  const current = await report('2026-02-01', '2026-02-28')
  assert.deepEqual(current?.trialBalance, { debit: '1200.00', credit: '1200.00' })
  assert.deepEqual(current?.profitAndLoss, { income: '200.00', expense: '-40.28', net: '240.28' })
  assert.deepEqual(current?.balanceSheet, { assets: '1180.28', liabilities: '0.00', equity: '1000.00',
    priorEarnings: '-60.00', periodEarnings: '240.28' })
  const detail = await db.$transaction(tx => readGeneralLedgerJournal(tx, scope, accrual.id))
  assert.equal(detail.journal.reversedById, reversal.id)
  assert.equal(detail.journal.actorId, user.id)
  assert.equal((await db.$transaction(tx => readGeneralLedgerJournal(tx, scope, accrual.id, closed.sequence)))
    .journal.reversedById, null)
  await assert.rejects(db.$transaction(tx => readGeneralLedgerJournal(tx, other.scope, accrual.id)), { reason: 'not_found' })
  const expenseHistory = await db.$transaction(tx => readGeneralLedgerHistory(tx, scope,
    { accountId: expense, throughSequence: closed.sequence }))
  assert.deepEqual(expenseHistory.rows.map(row => row.id), [accrual.id])
  const bookId = current!.bookId
  await assert.rejects(db.financeGeneralLedgerOperation.create({ data: {
    bookId, key: randomUUID(), sequence: BigInt(current!.throughSequence) + 1n, actorId: user.id, inputHash: '0'.repeat(64),
    action: 'post', journalKind: 'manual', memo: 'Incomplete direct SQL writer', effectiveOn: cashDate('2026-02-03'),
  } }), /unbalanced general ledger journal/)
})

dbTest('an approval failure rolls back the journal and concurrent approvals complete only once', async t => {
  const { db, actor, report, bank, income } = await ledgerWorld(t)
  const current = await report('2026-02-01', '2026-02-28')
  const pending = { action: 'post', kind: 'manual', date: '2026-02-03', memo: 'Approval transaction rollback',
    lines: balanced(bank, income, '1.01') } as const
  await assert.rejects(saveGeneralLedger(db, actor, { key: randomUUID(), command: pending }, { approval: {
    async check(_tx, replaying) { assert.equal(replaying, false) },
    async complete(tx, receipt) {
      assert.equal(await tx.financeGeneralLedgerLine.count({ where: { operationId: receipt.id } }), 2)
      throw Error('Approval completion failed')
    },
  } }), /Approval completion failed/)
  assert.equal((await report('2026-02-01', '2026-02-28'))?.throughSequence, current!.throughSequence)
  const approvalInput = { key: randomUUID(), command: pending }
  const approvalChecks: boolean[] = []
  let approvalCompletions = 0
  const approval = {
    async check(_tx: unknown, replaying: boolean) { approvalChecks.push(replaying) },
    async complete() { approvalCompletions++ },
  }
  const [first, second] = await Promise.all([
    saveGeneralLedger(db, actor, approvalInput, { approval }),
    saveGeneralLedger(db, actor, approvalInput, { approval }),
  ])
  assert.deepEqual(first, second)
  assert.deepEqual(approvalChecks, [false, true])
  assert.equal(approvalCompletions, 1)

})

dbTest('late adjustments use the original exchange rate and leave the closed period intact', async t => {
  const { db, scope, actor, write, report, bank, expense, payable } = await ledgerWorld(t)
  await write({ action: 'post', kind: 'accrual', date: '2026-01-31', memo: 'January services',
    lines: balanced(expense, payable, '60.00') })
  const cashAccount = await saveFinanceCash(db, actor, randomUUID(), { action: 'account', name: 'US bank', date: '2026-01-01',
    opening: { amount: '0', currency: 'USD' } })
  const lateCash = await saveFinanceCash(db, actor, randomUUID(), { action: 'entry', accountId: cashAccount.resultId,
    date: '2026-01-30', description: 'January paper invoice arrived later', amount: '-25', supplierId: null, receiptId: null })
  const review = await db.$transaction(tx => readGeneralLedgerCloseReview(tx, scope, '2026-01-31'))
  const current = await report('2026-01-01', '2026-01-31')
  await write({ action: 'close', date: '2026-01-31', memo: 'Review complete',
    expectedThroughSequence: current!.throughSequence, expectedSourceCoverage: review.hash })
  const selectedCashBook = await db.financeCashBook.findUniqueOrThrow({ where: { organizationId_teamId: scope } })
  const rate = await db.financeExchangeRate.create({ data: { bookId: selectedCashBook.id, fromCurrency: 'USD',
    toCurrency: 'GBP', effectiveOn: cashDate('2026-02-02'), rate: '0.8', source: 'Bank rate', revision: 1 } })
  const januaryRate = await db.financeExchangeRate.create({ data: { bookId: selectedCashBook.id, fromCurrency: 'USD',
    toCurrency: 'GBP', effectiveOn: cashDate('2026-01-30'), rate: '0.8', source: 'January bank rate', revision: 1 } })
  const adjustment = { action: 'post', kind: 'adjustment', date: '2026-02-05', memo: 'Late January source',
    lines: balanced(expense, bank, '20.00'), source: { primary: { kind: 'cash_entry', id: lateCash.resultId },
      rateId: januaryRate.id, priorPeriod: { sourceDate: '2026-01-30', reason: 'Document received after close' } } } as const
  await assert.rejects(write({ ...adjustment, source: { ...adjustment.source, priorPeriod: undefined } }), { reason: 'invalid' })
  await assert.rejects(write({ ...adjustment, source: { ...adjustment.source, rateId: rate.id } }), { reason: 'unmapped' })
  await assert.rejects(write({ ...adjustment, date: '2026-01-31' }), { reason: 'closed' })
  const adjusted = await write(adjustment)
  await assert.rejects(write(adjustment), { reason: 'conflict' })
  const evidence = await db.financeGeneralLedgerSource.findFirstOrThrow({ where: { operationId: adjusted.id } })
  assert.match(JSON.stringify(evidence.evidence), /Document received after close/)
  assert.match(JSON.stringify(evidence.evidence), /"sourceDate":"2026-01-30"/)
  const adjustedJournal = await db.$transaction(tx => readGeneralLedgerJournal(tx, scope, adjusted.id))
  assert.deepEqual(adjustedJournal.journal.priorPeriodSource, adjustment.source.priorPeriod)
  const january = { from: '2026-01-01', until: '2026-01-31', throughSequence: adjusted.sequence }
  const afterAdjustment = await db.$transaction(tx => readGeneralLedgerSources(tx, scope, 'cash_entry', undefined, january))
  const carried = afterAdjustment.rows.find(row => row.ref.id === lateCash.resultId)
  assert.equal(carried?.journalId, adjusted.id)
  assert.equal(carried?.postedBySequence, false)
  assert.deepEqual((await report(january.from, january.until))?.profitAndLoss, { income: '0.00', expense: '60.00', net: '-60.00' })
})
