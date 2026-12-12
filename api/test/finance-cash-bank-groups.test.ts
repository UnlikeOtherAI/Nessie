import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import type { FinanceCashStatementInput } from '@nessie/schemas/finance-cash'
import { inspectBankSource } from '../src/services/finance-cash/bank-import.js'
import { cashBook, dbTest } from './finance-cash-book.fixture.js'

const csv = (...lines: string[]) =>
  Buffer.from(['reference,date,description,amount', ...lines].join('\r\n') + '\r\n').toString('base64')
const statement = (accountId: string, closingAmount: string, endDate: string, original: string):
  FinanceCashStatementInput => ({ accountId, endDate, closingAmount, filename: null, original })
const group = (lineId: string, entryIds: string[], expectedEntryIds: string[] = []) =>
  ({ action: 'matchGroup', lineId, entryIds, expectedEntryIds }) as const

async function bank(t: TestContext) {
  const { db, actor, scope, write, inventory } = await cashBook(t, ['view', 'create', 'link'])
  const read = (filters: Record<string, string | number>) => inventory('reconciliation', actor, filters)
  const book = await db.financeCashBook.create({ data: scope, select: { id: true } })
  const open = async (name: string, currency: 'GBP' | 'JPY' | 'KWD', opening: string) =>
    (await db.financeCashAccount.create({ data: { bookId: book.id, name, currency, opening,
      openedOn: new Date('2024-01-01T00:00:00Z') }, select: { id: true } })).id
  const view = async (statementId: string) =>
    (await read({ statementView: 'statements', statementId })).rows[0]!.statement!
  const review = (input: FinanceCashStatementInput) => inspectBankSource(db, book.id, input)
  return { db, scope, write, read, open, view, review }
}

async function transferLine(t: TestContext) {
  const fixture = await bank(t)
  const { db, open, write, read } = fixture
  const [main, yen] = await Promise.all([open('Main', 'GBP', '1000'), open('Yen', 'JPY', '10000')])
  const principal = (await write({ action: 'transfer', accountId: main, destinationId: yen, date: '2024-02-05',
    description: 'Yen float', amount: '100', receivedAmount: '19000', feeAmount: '2' })).resultId
  const legs = await db.financeCashEntry.findMany({ where: { accountId: { in: [main, yen] } },
    select: { id: true, accountId: true, amount: true, transferFeeForId: true } })
  const fee = legs.find(leg => leg.transferFeeForId === principal)!.id
  const destination = legs.find(leg => leg.accountId === yen)!.id
  const mainImport = { action: 'statementImport',
    source: statement(main, '898', '2024-02-29', csv('FX-1,2024-02-05,Transfer and charge,-102.00')) } as const
  const mainStatement = (await write(mainImport)).resultId
  const combined = (await read({ statementView: 'unmatched', statementId: mainStatement })).rows[0]!
  return { ...fixture, main, yen, principal, fee, destination, mainStatement, combined }
}

dbTest('concurrent bank imports store one statement, attachment and usage record', async t => {
  const { db, scope, open, write } = await bank(t)
  const main = await open('Main', 'GBP', '1000')
  const command = { action: 'statementImport',
    source: statement(main, '898', '2024-02-29', csv('FX-1,2024-02-05,Transfer and charge,-102.00')) } as const
  const key = randomUUID()
  const [first, replay] = await Promise.all([write(command, key), write(command, key)])
  assert.deepEqual(first, replay)
  assert.equal(await db.attachment.count({ where: { organizationId: scope.organizationId } }), 1)
  assert.equal(await db.storageUsageEvent.count({ where: { organizationId: scope.organizationId } }), 1)
})

dbTest('one combined bank line admits only its exact transfer legs', async t => {
  const { write, read, principal, fee, destination, combined } = await transferLine(t)
  assert.deepEqual((await read({ candidateFor: combined.id })).rows, [], 'No single movement has the combined amount')
  assert.deepEqual((await read({ candidateFor: combined.id, candidateGroup: 'true' })).rows.map(row => row.id).sort(),
    [principal, fee].sort(), 'The destination leg belongs to its own account')
  await assert.rejects(write(group(combined.id, [principal])), { code: 'conflict' })
  await assert.rejects(write(group(combined.id, [principal, destination])), { code: 'not_found' })
})

dbTest('concurrent grouped matches record one history entry and protect the matched transfer', async t => {
  const { write, read, principal, fee, combined } = await transferLine(t)
  const key = randomUUID()
  const [first, replay] = await Promise.all([write(group(combined.id, [principal, fee]), key),
    write(group(combined.id, [principal, fee]), key)])
  assert.deepEqual(first, replay)
  const matched = (await read({ lineId: combined.id, lineHistoryPage: 1 })).rows[0]!
  assert.deepEqual(matched.matchedEntries?.map(entry => [entry.id, entry.amount]), [[principal, '-100.00'], [fee, '-2.00']])
  assert.equal(matched.matchHistory?.total, 1)
  assert.deepEqual(matched.matchHistory?.rows[0]?.entries.map(entry => entry.id).sort(), [principal, fee].sort())
  await assert.rejects(write({ action: 'reverseEntry', entryId: principal, date: '2024-02-06',
    description: 'Matched transfer' }), { code: 'matched_entry' })
})

dbTest('a settled fee cannot be reused and the destination leg settles its own statement', async t => {
  const { main, yen, principal, fee, destination, combined, write, read } = await transferLine(t)
  await write(group(combined.id, [principal, fee]))
  const separate = (await write({ action: 'statementImport',
    source: statement(main, '896', '2024-03-31', csv('FEE-2,2024-03-05,Charge listed again,-2.00')) })).resultId
  const again = (await read({ statementView: 'unmatched', statementId: separate })).rows[0]!
  assert.deepEqual((await read({ candidateFor: again.id })).rows, [])
  await assert.rejects(write(group(again.id, [fee])), { code: 'conflict' }, 'A movement settles one line')

  const yenStatement = (await write({ action: 'statementImport',
    source: statement(yen, '29000', '2024-02-29', csv('IN-1,2024-02-05,Transfer received,19000')) })).resultId
  const arrived = (await read({ statementView: 'unmatched', statementId: yenStatement })).rows[0]!
  await write(group(arrived.id, [destination]))
})

dbTest('closed bank periods protect the grouped match and reopening preserves its history', async t => {
  const { principal, fee, combined, mainStatement, write, read, view } = await transferLine(t)
  await write(group(combined.id, [principal, fee]))
  const status = await view(mainStatement)
  assert.deepEqual([status.unmatched, status.unmatchedEntries, status.canClose], [0, 0, true])
  await write({ action: 'statementClose', statementId: mainStatement, expectedRevision: 1 })
  await assert.rejects(write(group(combined.id, [], [principal, fee])), { code: 'closed_period' })
  await write({ action: 'statementReopen', statementId: mainStatement, expectedRevision: 2, reason: 'Split the rows' })
  await assert.rejects(write({ action: 'match', lineId: combined.id, entryId: null, expectedEntryId: principal }),
    { code: 'conflict' }, 'A single-entry command cannot drop part of a group')
  await write(group(combined.id, [], [fee, principal]))
  const removed = (await read({ lineId: combined.id, lineHistoryPage: 1 })).rows[0]!
  assert.equal(removed.matched, false)
  assert.equal(removed.matchHistory?.total, 2)
})

dbTest('separately listed bank charges match individually and repeated imports are refused', async t => {
  const { db, open, write, read, review } = await bank(t)
  const main = await open('Main', 'GBP', '896')
  const quiet = await open('Quiet', 'GBP', '500')
  const split = (await write({ action: 'statementImport', source: statement(main, '845', '2024-04-30',
    csv('T-2,2024-04-02,Second transfer,-50.00', 'C-2,2024-04-02,Second charge,-1.00')) })).resultId
  const second = (await write({ action: 'transfer', accountId: main, destinationId: quiet, date: '2024-04-02',
    description: 'Reserve top up', amount: '50', feeAmount: '1' })).resultId
  const rows = (await read({ statementView: 'unmatched', statementId: split })).rows
  for (const row of rows) {
    const [only] = (await read({ candidateFor: row.id })).rows
    assert.ok(only, 'Each listed row has its own movement')
    await write({ action: 'match', lineId: row.id, entryId: only.id, expectedEntryId: null })
  }
  assert.equal((await db.financeCashEntry.findUniqueOrThrow({ where: { id: second } })).matchedLineId !== null, true)
  const repeated = statement(main, '845', '2024-05-31', csv('T-2,2024-04-02,Second transfer,-50.00'))
  assert.deepEqual((await review(repeated)).review.rows.map(row => row.duplicate), [true])
  await assert.rejects(write({ action: 'statementImport', source: repeated }), { code: 'conflict' })
})

dbTest('an empty bank period requires the right balance and closes without invented lines', async t => {
  const { db, open, write, view, review } = await bank(t)
  const nothing = csv()
  const untouched = await open('Dormant', 'GBP', '25')
  assert.deepEqual((await review(statement(untouched, '24', '2024-01-31', nothing))).review.issues,
    [{ code: 'emptyBalance' }])
  const january = (await write({ action: 'statementImport',
    source: statement(untouched, '25', '2024-01-31', nothing) })).resultId
  const february = (await write({ action: 'statementImport',
    source: statement(untouched, '25', '2024-02-29', nothing) })).resultId
  assert.notEqual(january, february, 'The same header-only bytes describe two different periods')
  assert.equal((await review(statement(untouched, '25', '2024-02-29', nothing))).review.existingId, february)
  assert.deepEqual((await review(statement(untouched, '25', '2024-02-29',
    Buffer.from('date,reference,description,amount\n').toString('base64')))).review.issues, [{ code: 'samePeriod' }])
  assert.equal((await db.financeCashStatementLine.count({ where: { accountId: untouched } })), 0)
  assert.equal((await view(january)).canClose, true)
  await write({ action: 'statementClose', statementId: january, expectedRevision: 1 })
})

dbTest('grouped three-decimal bank deposits retain every minor unit', async t => {
  const { open, write, read, view } = await bank(t)
  const dinars = await open('Dinars', 'KWD', '0')
  const deposits = []
  for (const amount of ['499999999999999999.999', '500000000000000000.000']) {
    deposits.push((await write({ action: 'entry', accountId: dinars, amount, date: '2024-02-05',
      description: 'Deposit', receiptId: null, supplierId: null })).resultId)
  }
  const large = '999999999999999999.999'
  const exactStatement = (await write({ action: 'statementImport',
    source: statement(dinars, large, '2024-02-29', csv('KWD-1,2024-02-05,Combined deposit,' + large)) })).resultId
  const exactLine = (await read({ statementView: 'unmatched', statementId: exactStatement })).rows[0]!
  await write(group(exactLine.id, deposits))
  assert.equal((await view(exactStatement)).canClose, true, 'A three-decimal group retains every minor unit')
})
