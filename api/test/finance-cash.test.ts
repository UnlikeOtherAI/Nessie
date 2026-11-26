import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { FinanceCashQuerySchema, type FinanceCashCommand, type FinanceCashArea } from '@nessie/schemas/finance-cash'
import { inspectBankSource } from '../src/services/finance-cash/bank-import.js'
import { saveFinanceCash, readFinanceCash } from '../src/services/finance-cash/service.js'
import { dayString, cashDate, nextCashDate } from '../src/services/finance-cash/values.js'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { admitLocalFinanceHuman } from './finance-authority.fixture.js'

test('monthly and yearly entries return to their original day after a short month', () => {
  const start = cashDate('2024-01-31')
  const february = nextCashDate(start, start, 'month', 1)
  assert.equal(dayString(february), '2024-02-29')
  assert.equal(dayString(nextCashDate(february, start, 'month', 1)), '2024-03-31')
  assert.equal(dayString(nextCashDate(february, february, 'year', 1)), '2025-02-28')
})

test('team cash book persists movements, matches and originals exactly once and isolates teams', {
  skip: !process.env.DATABASE_URL,
}, async () => {
  const db = new PrismaClient()
  const user = await db.user.create({ data: { superAdmin: true } })
  const org = await db.organization.create({ data: {} })
  const project = await db.project.create({ data: { organizationId: org.id, name: 'Cash book check' } })
  try {
    await db.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'member' } })
    const teamActor = async () => {
      const team = await db.team.create({ data: { projectId: project.id } })
      await db.teamMember.create({ data: { teamId: team.id, userId: user.id } })
      for (const action of ['view', 'create', 'link'] as const) await createPolicyRule(db, {
        organizationId: org.id, scope: 'team', scopeId: team.id, action, resourceType: 'finance_cash',
        effect: 'allow', createdBy: user.id, bindings: [{ actorType: 'user', actorId: user.id }] })
      return admitLocalFinanceHuman(db, AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id },
        tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: randomUUID() } }))
    }
    const actor = await teamActor(), other = await teamActor()
    const write = (cmd: FinanceCashCommand, key = randomUUID()) => saveFinanceCash(db, actor, key, cmd)
    const inventory = (area: FinanceCashArea, viewer = actor) =>
      readFinanceCash(db, viewer, FinanceCashQuerySchema.parse({ area }))
    assert.deepEqual((await inventory('accounts')).rows, [])
    const account = { action: 'account', name: 'Till', date: '2024-01-01', opening: { amount: '20', currency: 'GBP' } } as const
    const key = randomUUID()
    const [a,b] = await Promise.all([write(account, key), write(account, key)])
    assert.equal(a.resultId, b.resultId)
    await assert.rejects(write({ ...account, name: 'Other till' }, key), { code: 'conflict' })
    const accountId = a.resultId
    const reserve = (await write({ ...account, name: 'Reserve', opening: { currency: 'GBP', amount: '0' } })).resultId
    const supplier = await write({ action: 'supplier', name: 'Paper shop', reference: 'SUP-5' })
    const original = Buffer.from('%PDF-1.4\nexample original')
    const receipt = await write({ action: 'receipt', label: 'Paper', date: '2024-01-15',
      money: { currency: 'GBP', amount: '1.05' }, supplierId: supplier.resultId, filename: 'paper.pdf',
      mime: 'application/pdf', original: original.toString('base64') })
    const entry = { action: 'entry', accountId, description: 'Paper', date: '2024-01-15',
      amount: '-1.05', supplierId: null, receiptId: receipt.resultId } as const
    await assert.rejects(saveFinanceCash(db, other, randomUUID(), entry), { code: 'not_found' })
    const movement = await write(entry)
    await assert.rejects(write(entry), { code: 'conflict' })
    const storedReceipt = await db.financeCashReceipt.findUniqueOrThrow({ where: { id: receipt.resultId } })
    assert.deepEqual(Buffer.from(storedReceipt.original), original)
    await write({ action: 'transfer', accountId, destinationId: reserve, date: entry.date, description: 'Float', amount: '2.00' })
    const statement = { action: 'import', accountId, lines: [{ externalId: 'EXT-1', date: entry.date,
      description: 'Paper', amount: '-1.05' }] } as const
    await write({ ...statement, lines: [...statement.lines] })
    await write({ ...statement, lines: [...statement.lines] })
    const lines = await inventory('reconciliation')
    assert.equal(lines.total, 1)
    const match = { action: 'match' as const, lineId: lines.rows[0]!.id, entryId: movement.resultId, expectedEntryId: null }
    await write(match)
    await assert.rejects(write(match), { code: 'conflict' })
    assert.equal((await inventory('reconciliation')).rows[0]?.matched, true)
    const schedule = await write({ action: 'schedule', accountId, description: 'Monthly fee', amount: '-1',
      date: '2024-01-31', interval: 1, unit: 'month', count: 2, endsOn: null })
    await write({ action: 'postScheduled', scheduleId: schedule.resultId, expectedDate: '2024-01-31' })
    assert.equal((await inventory('schedules')).rows[0]?.nextDate, '2024-02-29')
    assert.equal((await inventory('accounts')).rows.find(r => r.id === accountId)?.amount, '15.95')
    assert.deepEqual((await inventory('reports')).rows.map(r => [r.currency, r.incoming, r.outgoing]), [['GBP', '0.00', '2.05']])
    assert.deepEqual((await inventory('transactions', other)).rows, [])
    const yen = (await write({ ...account, name: 'Yen account', opening: {
      amount: '100', currency: 'JPY',
    } })).resultId
    const yenBook = await db.financeCashAccount.findUniqueOrThrow({ where: { id: yen }, select: { bookId: true } })
    const yenEntry = { action: 'entry', accountId: yen, description: 'Printing', date: '2024-02-15',
      amount: '-5', supplierId: null, receiptId: null } as const
    const eligible = await write(yenEntry)
    await write({ ...yenEntry, date: '2024-03-01', description: 'Too late' })
    await write({ ...yenEntry, accountId: reserve, description: 'Different currency and account' })
    const raw = (lines: string) => Buffer.from('date,reference,description,amount\r\n' + lines).toString('base64')
    const originalStatement = raw('2024-02-15,J-1,"Printing, January",-5\r\n')
    const source = { accountId: yen, endDate: '2024-02-29', closingAmount: '96', filename: 'february.csv',
      original: originalStatement }
    const invalid = { ...source, original: raw('2024-02-15,J-1,"Printing, January",-5\r\n2024-02-16,J-2,Fraction,-1.5') }
    const review = (input: typeof source) => inspectBankSource(db, yenBook.bookId, input)
    assert.deepEqual((await review(invalid)).review.issues, [{ code: 'rowAmount', row: 3 }])
    await assert.rejects(write({ action: 'statementImport', source: invalid }), { code: 'invalid' })
    assert.equal((await inventory('reconciliation')).total, 1, 'The valid prefix of a bad CSV is never committed')
    assert.deepEqual((await review({ ...source,
      original: raw('2024-02-15,J-1,"Unfinished quote,-5'),
    })).review.issues, [{ code: 'syntax' }])
    await assert.rejects(saveFinanceCash(db, other, randomUUID(), { action: 'statementImport', source }), { code: 'not_found' })
    const [statementA, statementB] = await Promise.all([
      write({ action: 'statementImport', source }), write({ action: 'statementImport', source }),
    ])
    assert.equal(statementA.resultId, statementB.resultId, 'Independently retried files reuse the original statement')
    const statementId = statementA.resultId
    const stored = await db.financeCashStatement.findUniqueOrThrow({ where: { id: statementId } })
    assert.deepEqual(Buffer.from(stored.original), Buffer.from(originalStatement, 'base64'))
    const collision = { ...source, original: raw('2024-02-15,J-1,Altered,-5') }
    assert.deepEqual((await review(collision)).review.issues, [{ code: 'referenceConflict', row: 2 }])
    const read = (filters: object, viewer = actor) => readFinanceCash(db, viewer,
      FinanceCashQuerySchema.parse({ area: 'reconciliation', ...filters }))
    const openLines = await read({ statementView: 'unmatched', statementId })
    assert.equal(openLines.total, 1)
    const line = openLines.rows[0]!
    assert.equal(line.currency, 'JPY')
    assert.equal(line.amount, '-5')
    assert.deepEqual(line.source, { statementId, filename: source.filename, endDate: source.endDate, row: 2 })
    const choices = await read({ candidateFor: line.id })
    assert.deepEqual(choices.rows.map(row => row.id), [eligible.resultId])
    assert.deepEqual((await read({ statementView: 'statements', statementId }, other)).rows, [])
    const close = { action: 'statementClose', statementId, expectedRevision: 1 } as const
    await assert.rejects(write(close), { code: 'conflict' })
    const yenMatch = { action: 'match', lineId: line.id, entryId: eligible.resultId, expectedEntryId: null } as const
    await write(yenMatch)
    assert.equal((await read({ statementView: 'matched', statementId })).rows[0]?.matchedEntry?.description, 'Printing')
    await assert.rejects(write(close), { code: 'conflict' })
    const statementView = async () => (await read({ statementView: 'statements', statementId })).rows[0]?.statement
    assert.equal((await statementView())?.difference, '-1')
    await write({ action: 'statementCorrect', statementId, expectedRevision: 1, endDate: source.endDate,
      closingAmount: '95', reason: 'Confirmed bank balance' })
    assert.equal((await statementView())?.canClose, true)
    await write({ ...close, expectedRevision: 2 })
    assert.equal((await statementView())?.closed, true)
    const undoMatch = { ...yenMatch, entryId: null, expectedEntryId: eligible.resultId }
    await assert.rejects(write(undoMatch), { code: 'closed_period' })
    await assert.rejects(write(yenEntry), { code: 'closed_period' })
    await assert.rejects(write({ ...close, expectedRevision: 3 }), { code: 'conflict' })
    await write({ action: 'statementReopen', statementId, expectedRevision: 3, reason: 'Review the payment' })
    assert.equal((await statementView())?.closed, false)
    const history = (await statementView())?.history
    assert.deepEqual(history?.map(event => [event.action, event.recordedBalance, event.reason]), [
      ['reopened', '95', 'Review the payment'], ['closed', '95', null], ['corrected', '95', 'Confirmed bank balance'],
    ])
    await write(undoMatch)
    assert.equal((await read({ statementView: 'unmatched', statementId })).total, 1)
    await db.teamMember.deleteMany({ where: { teamId: actor.tenant.teamId, userId: user.id } })
    await assert.rejects(inventory('receipts'), { statusCode: 404 })
  } finally {
    // The foreign keys intentionally retain accounting history until explicit teardown.
    const book = { organizationId: org.id }
    const bookIds = (await db.financeCashBook.findMany({ where: book, select: { id: true } })).map(b => b.id)
    const byBook = { bookId: { in: bookIds } }
    try {
      await db.financeCashStatementLine.deleteMany({ where: byBook })
      await db.financeCashStatementEvent.deleteMany({ where: { statement: byBook } })
      await db.financeCashStatement.deleteMany({ where: byBook })
      await db.financeCashEntry.deleteMany({ where: byBook })
      await db.financeCashSchedule.deleteMany({ where: byBook })
      await db.financeCashReceipt.deleteMany({ where: byBook })
      await db.financeCashSupplier.deleteMany({ where: byBook })
      await db.financeCashAccount.deleteMany({ where: byBook })
      await db.financeCashMutation.deleteMany({ where: byBook })
      await db.financeCashBook.deleteMany({ where: book })
      await db.organization.delete({ where: { id: org.id } })
      await db.user.delete({ where: { id: user.id } })
    } finally { await db.$disconnect() }
  }
})
