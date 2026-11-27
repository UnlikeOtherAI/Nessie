import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { FinanceCashQuerySchema, type FinanceCashCommand, type FinanceCashStatementInput } from '@nessie/schemas/finance-cash'
import { inspectBankSource } from '../src/services/finance-cash/bank-import.js'
import { readFinanceCash, saveFinanceCash } from '../src/services/finance-cash/service.js'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { admitLocalFinanceHuman } from './finance-authority.fixture.js'
import { createReceiptFiles } from './finance-cash-files.fixture.js'

const csv = (...lines: string[]) =>
  Buffer.from(['reference,date,description,amount', ...lines].join('\r\n') + '\r\n').toString('base64')

test('a bank line combines exact movements once, and a quiet period needs no invented lines', {
  skip: !process.env.DATABASE_URL,
}, async t => {
  const db = new PrismaClient()
  const originals = await createReceiptFiles(db)
  t.after(originals.close)
  const user = await db.user.create({ data: { superAdmin: true } })
  const org = await db.organization.create({ data: {} })
  const project = await db.project.create({ data: { organizationId: org.id, name: 'Grouped bank match' } })
  try {
    await db.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'member' } })
    const team = await db.team.create({ data: { projectId: project.id } })
    await db.teamMember.create({ data: { teamId: team.id, userId: user.id } })
    for (const action of ['view', 'create', 'link'] as const) await createPolicyRule(db, {
      organizationId: org.id, scope: 'team', scopeId: team.id, action, resourceType: 'finance_cash',
      effect: 'allow', createdBy: user.id, bindings: [{ actorType: 'user', actorId: user.id }] })
    const actor = await admitLocalFinanceHuman(db, AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: user.id }, tenant: { organizationId: org.id, teamId: team.id },
      actionContext: { requestId: randomUUID() },
    }))
    const write = (command: FinanceCashCommand, key = randomUUID()) =>
      saveFinanceCash(db, actor, key, command, originals.files)
    const read = (filters: object) => readFinanceCash(db, actor,
      FinanceCashQuerySchema.parse({ area: 'reconciliation', ...filters }))
    const open = async (name: string, currency: 'GBP' | 'JPY' | 'KWD', amount: string) => (await write({
      action: 'account', name, date: '2024-01-01', opening: { currency, amount } })).resultId
    const main = await open('Main', 'GBP', '1000')
    const yen = await open('Yen', 'JPY', '10000')
    const quiet = await open('Quiet', 'GBP', '500')
    const principal = (await write({ action: 'transfer', accountId: main, destinationId: yen, date: '2024-02-05',
      description: 'Yen float', amount: '100', receivedAmount: '19000', feeAmount: '2' })).resultId
    const legs = await db.financeCashEntry.findMany({ where: { accountId: { in: [main, yen] } },
      select: { id: true, accountId: true, amount: true, transferFeeForId: true } })
    const fee = legs.find(leg => leg.transferFeeForId === principal)!.id
    const destination = legs.find(leg => leg.accountId === yen)!.id

    const statement = (accountId: string, closingAmount: string, endDate: string, original: string):
      FinanceCashStatementInput => ({ accountId, endDate, closingAmount, filename: null, original })
    const mainImport = { action: 'statementImport',
      source: statement(main, '898', '2024-02-29', csv('FX-1,2024-02-05,Transfer and charge,-102.00')) } as const
    const importKey = randomUUID()
    const [savedImport, replayedImport] = await Promise.all([
      write(mainImport, importKey), write(mainImport, importKey),
    ])
    assert.deepEqual(savedImport, replayedImport)
    const mainStatement = savedImport.resultId
    assert.equal(await db.attachment.count({ where: { organizationId: org.id } }), 1)
    assert.equal(await db.storageUsageEvent.count({ where: { organizationId: org.id } }), 1)
    const combined = (await read({ statementView: 'unmatched', statementId: mainStatement })).rows[0]!
    assert.deepEqual((await read({ candidateFor: combined.id })).rows, [], 'No single movement has the combined amount')
    assert.deepEqual((await read({ candidateFor: combined.id, candidateGroup: 'true' })).rows.map(row => row.id).sort(),
      [principal, fee].sort(), 'The destination leg belongs to its own account')
    const group = (lineId: string, entryIds: string[], expectedEntryIds: string[] = []) =>
      ({ action: 'matchGroup', lineId, entryIds, expectedEntryIds }) as const
    await assert.rejects(write(group(combined.id, [principal])), { code: 'conflict' })
    await assert.rejects(write(group(combined.id, [principal, destination])), { code: 'not_found' })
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

    const separate = (await write({ action: 'statementImport',
      source: statement(main, '896', '2024-03-31', csv('FEE-2,2024-03-05,Charge listed again,-2.00')) })).resultId
    const again = (await read({ statementView: 'unmatched', statementId: separate })).rows[0]!
    assert.deepEqual((await read({ candidateFor: again.id })).rows, [])
    await assert.rejects(write(group(again.id, [fee])), { code: 'conflict' }, 'A movement settles one line')

    const yenStatement = (await write({ action: 'statementImport',
      source: statement(yen, '29000', '2024-02-29', csv('IN-1,2024-02-05,Transfer received,19000')) })).resultId
    const arrived = (await read({ statementView: 'unmatched', statementId: yenStatement })).rows[0]!
    await write(group(arrived.id, [destination]))

    const view = async (statementId: string) =>
      (await read({ statementView: 'statements', statementId })).rows[0]!.statement!
    assert.deepEqual([(await view(mainStatement)).unmatched, (await view(mainStatement)).unmatchedEntries,
      (await view(mainStatement)).canClose], [0, 0, true])
    await write({ action: 'statementClose', statementId: mainStatement, expectedRevision: 1 })
    await assert.rejects(write(group(combined.id, [], [principal, fee])), { code: 'closed_period' })
    await write({ action: 'statementReopen', statementId: mainStatement, expectedRevision: 2, reason: 'Split the rows' })
    await assert.rejects(write({ action: 'match', lineId: combined.id, entryId: null, expectedEntryId: principal }),
      { code: 'conflict' }, 'A single-entry command cannot drop part of a group')
    await write(group(combined.id, [], [fee, principal]))
    const removed = (await read({ lineId: combined.id, lineHistoryPage: 1 })).rows[0]!
    assert.equal(removed.matched, false)
    assert.equal(removed.matchHistory?.total, 2)

    // A bank that lists the transfer and its charge separately keeps the one-to-one match.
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

    const book = await db.financeCashBook.findUniqueOrThrow({
      where: { organizationId_teamId: { organizationId: org.id, teamId: team.id } } })
    const nothing = csv()
    const review = (input: FinanceCashStatementInput) => inspectBankSource(db, book.id, input)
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
    const repeated = statement(main, '845', '2024-05-31', csv('T-2,2024-04-02,Second transfer,-50.00'))
    assert.deepEqual((await review(repeated)).review.rows.map(row => row.duplicate), [true])
    await assert.rejects(write({ action: 'statementImport', source: repeated }), { code: 'conflict' })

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
  } finally {
    // Match evidence is append-only and belongs to this test's synthetic organisation.
    await db.$disconnect()
  }
})
