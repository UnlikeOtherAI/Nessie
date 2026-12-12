import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { FinanceCashQuerySchema } from '@nessie/schemas/finance-cash'
import { inspectBankSource } from '../src/services/finance-cash/bank-import.js'
import { readBankStatementOriginal } from '../src/services/finance-cash/statement-read.js'
import { saveFinanceCash, readFinanceCash } from '../src/services/finance-cash/service.js'
import { admitLocalFinanceHuman } from './finance-authority.fixture.js'
import { account, cashBook, closeQuietAccount, dbTest } from './finance-cash-book.fixture.js'

async function bankStatementFixture(t: TestContext) {
  const book = await cashBook(t)
  const { write } = book
  const yen = (await write({ ...account, name: 'Yen account', opening: {
    amount: '100', currency: 'JPY',
  } })).resultId
  const yenEntry = { action: 'entry', accountId: yen, description: 'Printing', date: '2024-02-15',
    amount: '-5', supplierId: null, receiptId: null } as const
  const eligible = await write(yenEntry)
  const raw = (lines: string) => Buffer.from('date,reference,description,amount\r\n' + lines).toString('base64')
  const originalStatement = raw('2024-02-15,J-1,"Printing, January",-5\r\n')
  const source = { accountId: yen, endDate: '2024-02-29', closingAmount: '96', filename: 'february.csv',
    original: originalStatement }
  return { ...book, yen, yenEntry, eligible, raw, originalStatement, source }
}

dbTest('bank imports reject invalid rows and preserve one original, its usage and matching candidates', async t => {
  const { db, actor, teamActor, receiptFiles, write, inventory, scope, yen, yenEntry, eligible, raw, originalStatement, source } =
    await bankStatementFixture(t)
  const other = await teamActor()
  const accountId = (await write(account)).resultId
  const yenBook = await db.financeCashAccount.findUniqueOrThrow({ where: { id: yen }, select: { bookId: true } })
  await write({ ...yenEntry, date: '2024-03-01', description: 'Too late' })
  await write({ ...yenEntry, accountId, description: 'Different currency and account' })
  const invalid = { ...source, original: raw('2024-02-15,J-1,"Printing, January",-5\r\n2024-02-16,J-2,Fraction,-1.5') }
  const review = (input: typeof source) => inspectBankSource(db, yenBook.bookId, input)
  assert.deepEqual((await review(invalid)).review.issues, [{ code: 'rowAmount', row: 3 }])
  await assert.rejects(write({ action: 'statementImport', source: invalid }), { code: 'invalid' })
  const yenLines = await inventory('reconciliation', actor, { accountId: yen })
  assert.equal(yenLines.total, 0, 'The valid prefix of a bad CSV is never committed')
  assert.deepEqual(yenLines.selectedAccount, { id: yen, title: 'Yen account', archived: false })
  await assert.rejects(inventory('reconciliation', other, { accountId: yen }), { code: 'not_found' })
  assert.deepEqual((await review({ ...source,
    original: raw('2024-02-15,J-1,"Unfinished quote,-5'),
  })).review.issues, [{ code: 'syntax' }])
  await assert.rejects(saveFinanceCash(db, other, randomUUID(), { action: 'statementImport', source }), { code: 'not_found' })
  const priorReceipt = Buffer.from('%PDF-1.4\nexisting receipt')
  await write({ action: 'receipt', label: 'Existing receipt', date: '2024-01-15',
    money: { currency: 'GBP', amount: '1' }, supplierId: null, filename: 'receipt.pdf',
    mime: 'application/pdf', original: priorReceipt.toString('base64') })
  const [statementA, statementB] = await Promise.all([
    write({ action: 'statementImport', source }), write({ action: 'statementImport', source }),
  ])
  assert.equal(statementA.resultId, statementB.resultId, 'Independently retried files reuse the original statement')
  const statementId = statementA.resultId
  const stored = await db.financeCashStatement.findUniqueOrThrow({ where: { id: statementId } })
  assert.equal(stored.original, null)
  assert.ok(stored.originalAttachmentId)
  const bankOriginal = await readBankStatementOriginal(db, scope, statementId, receiptFiles.files)
  const statementBytes = Buffer.from(originalStatement, 'base64')
  assert.deepEqual(Buffer.from(bankOriginal.original), statementBytes)
  assert.equal(await receiptFiles.files.usageForScope(scope), BigInt(priorReceipt.length + statementBytes.length))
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
})

async function importedStatement(t: TestContext) {
  const book = await bankStatementFixture(t)
  const { db, actor, write, source } = book
  const statementId = (await write({ action: 'statementImport', source })).resultId
  const read = (filters: object) => readFinanceCash(db, actor, FinanceCashQuerySchema.parse({ area: 'reconciliation', ...filters }))
  const line = (await read({ statementView: 'unmatched', statementId })).rows[0]!
  const match = { action: 'match', lineId: line.id, entryId: book.eligible.resultId, expectedEntryId: null } as const
  const undoMatch = { ...match, entryId: null, expectedEntryId: book.eligible.resultId }
  return { ...book, statementId, read, line, match, undoMatch }
}

dbTest('corrected bank statements enforce closed periods and retain their reopening history', async t => {
  const { write, yenEntry, source, statementId, read, line, match, undoMatch } = await importedStatement(t)
  const close = { action: 'statementClose', statementId, expectedRevision: 1 } as const
  await assert.rejects(write(close), { code: 'conflict' })
  await write(match)
  assert.equal((await read({ statementView: 'matched', statementId })).rows[0]?.matchedEntries?.[0]?.description, 'Printing')
  await assert.rejects(write(close), { code: 'conflict' })
  const statementView = async () => (await read({ statementView: 'statements', statementId })).rows[0]?.statement
  assert.equal((await statementView())?.difference, '-1')
  await write({ action: 'statementCorrect', statementId, expectedRevision: 1, endDate: source.endDate,
    closingAmount: '95', reason: 'Confirmed bank balance' })
  const neutral = await write({ ...yenEntry, amount: '-6', description: 'Entered in error' })
  await write({ action: 'reverseEntry', entryId: neutral.resultId, date: '2024-02-20', description: 'Cancelled entry' })
  const corrected = await statementView()
  assert.equal(corrected?.unmatchedEntries, 0, 'Both sides of an unbanked correction precede closing')
  assert.equal(corrected?.canClose, true)
  await write({ ...close, expectedRevision: 2 })
  assert.equal((await statementView())?.closed, true)
  await assert.rejects(write(undoMatch), { code: 'closed_period' })
  await assert.rejects(write({ ...close, expectedRevision: 3 }), { code: 'conflict' })
  await write({ action: 'statementReopen', statementId, expectedRevision: 3, reason: 'Review the payment' })
  const reopened = await statementView()
  assert.equal(reopened?.closed, false)
  const history = reopened?.history
  assert.deepEqual(history?.map(event => [event.action, event.recordedBalance, event.reason]), [
    ['reopened', '95', 'Review the payment'], ['closed', '95', null], ['corrected', '95', 'Confirmed bank balance'],
  ])
  assert.equal((await write(undoMatch)).resultId, line.id)
  assert.equal((await read({ statementView: 'unmatched', statementId })).total, 1)
})

dbTest('closed bank periods reject backdated entries and keep blocked schedule occurrences due', async t => {
  const { actor, write, inventory } = await cashBook(t)
  const { accountId } = await closeQuietAccount(write)
  await assert.rejects(write({ action: 'entry', accountId, date: '2024-02-15', description: 'Printing',
    amount: '-5', receiptId: null, supplierId: null }), { code: 'closed_period' })
  const due = await write({ action: 'schedule', accountId, description: 'Historical due item', amount: '-2',
    date: '2024-02-28', interval: 1, unit: 'month', count: 1, endsOn: null })
  await assert.rejects(write({ action: 'postScheduled', scheduleId: due.resultId, expectedDate: '2024-02-28' }),
    { code: 'closed_period' })
  assert.equal((await inventory('schedules', actor, { scheduleId: due.resultId })).rows[0]?.nextDate, '2024-02-28')
})

dbTest('bank match history survives a reconnect, concurrent delivery and replay without exposing another team', async t => {
  const { db, user, actor, teamActor, write, yenEntry, eligible, line, match, undoMatch } = await importedStatement(t)
  const other = await teamActor()
  const matchKey = randomUUID()
  const [matched, replay] = await Promise.all([write(match, matchKey), write(match, matchKey)])
  assert.deepEqual(matched, replay)
  const undoKey = randomUUID()
  assert.equal((await write(undoMatch, undoKey)).resultId, line.id)
  const reconnected = new PrismaClient()
  try {
    const retryActor = await admitLocalFinanceHuman(reconnected, AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: user.id }, tenant: actor.tenant,
      actionContext: { requestId: randomUUID() },
    }))
    const query = FinanceCashQuerySchema.parse({ area: 'reconciliation', lineId: line.id, lineHistoryPage: 1 })
    const retried = await saveFinanceCash(reconnected, retryActor, undoKey, undoMatch)
    assert.deepEqual(retried, { key: undoKey, resultId: line.id })
    const detail = (await readFinanceCash(reconnected, retryActor, query)).rows[0]
    const posting = { id: eligible.resultId, description: 'Printing', date: yenEntry.date, currency: 'JPY', amount: '-5' }
    assert.equal(detail?.matched, false)
    assert.equal(detail?.matchHistory?.total, 2)
    assert.deepEqual(detail?.matchHistory?.rows.map(({ at: _at, ...event }) => event), [
      { key: undoKey, actorId: user.id, previousEntries: [posting], entries: [] },
      { key: matchKey, actorId: user.id, previousEntries: [], entries: [posting] },
    ])
    assert.ok(detail!.matchHistory!.rows.every(event => Number.isFinite(Date.parse(event.at))))
    assert.deepEqual((await readFinanceCash(reconnected, other, query)).rows, [])
  } finally { await reconnected.$disconnect() }
  await assert.rejects(db.financeCashBankMatchEvent.updateMany({
    where: { lineId: line.id }, data: { actorId: randomUUID() },
  }))
  await assert.rejects(db.financeCashBankMatchEvent.deleteMany({ where: { lineId: line.id } }))
})
