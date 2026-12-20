import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { cashBusinessDate, FinanceCashQuerySchema, type FinanceCashArea, type FinanceCashCommand } from '@nessie/schemas/finance-cash'
import { saveFinanceCash, readFinanceCash } from '../src/services/finance-cash/service.js'
import { readCashReceiptOriginal } from '../src/services/finance-cash/receipts.js'
import { receiptBytes, dayString, cashDate, nextCashDate } from '../src/services/finance-cash/values.js'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { backendPid, fenceGate, fenceTransactionBoundary, waitForFenceBlocker, waitForFenceEntry }
  from './finance-native-commit-fence.fixture.js'
import { account, cashBook, dbTest } from './finance-cash-book.fixture.js'

test('monthly and yearly entries return to their original day after a short month', () => {
  const start = cashDate('2024-01-31')
  const february = nextCashDate(start, start, 'month', 1)
  assert.equal(dayString(february), '2024-02-29')
  assert.equal(dayString(nextCashDate(february, start, 'month', 1)), '2024-03-31')
  assert.equal(dayString(nextCashDate(february, february, 'year', 1)), '2025-02-28')
  assert.equal(dayString(nextCashDate(start, start, 'month', 1, 'skip')), '2024-03-31')
  const instant = new Date('2026-11-26T01:00:00.000Z')
  assert.equal(cashBusinessDate(instant, 'America/New_York'), '2026-11-25')
  assert.equal(cashBusinessDate(instant, 'Europe/Prague'), '2026-11-26')
})

dbTest('cash receipts and imported movements post once and keep team balances isolated', async t => {
  const { db, user, actor, teamActor, receiptFiles, write, inventory, scope } = await cashBook(t)
  const other = await teamActor()
  assert.deepEqual((await inventory('accounts')).rows, [])
  const key = randomUUID()
  const [a,b] = await Promise.all([write(account, key), write(account, key)])
  assert.equal(a.resultId, b.resultId)
  await assert.rejects(write({ ...account, name: 'Other till' }, key), { code: 'conflict' })
  const accountId = a.resultId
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
  await assert.rejects(write({ action: 'reverseEntry', entryId: movement.resultId, date: entry.date,
    description: 'Receipt-linked expense' }), { code: 'conflict' })
  const savedReceipt = await db.financeCashReceipt.findUniqueOrThrow({ where: { id: receipt.resultId } })
  assert.equal(savedReceipt.original, null)
  assert.ok(savedReceipt.originalAttachmentId)
  const kept = await readCashReceiptOriginal(db, scope, receipt.resultId, receiptFiles.files)
  assert.deepEqual(kept.original, original)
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
  assert.equal((await inventory('accounts')).rows[0]?.amount, '18.95')
  await db.teamMember.deleteMany({ where: { teamId: actor.tenant.teamId, userId: user.id } })
  await assert.rejects(inventory('receipts'), { statusCode: 404 })
})

dbTest('cash balances and reports use the ledger date and exclude transfers from expenses', async t => {
  const { actor, teamActor, write, inventory } = await cashBook(t)
  const other = await teamActor()
  const accountId = (await write(account)).resultId
  const reserve = (await write({ ...account, name: 'Reserve', opening: { currency: 'GBP', amount: '0' } })).resultId
  const entry = { action: 'entry', accountId, date: '2024-01-15', amount: '-1.05', description: 'Paper',
    supplierId: null, receiptId: null } as const
  await write(entry)
  await write({ action: 'transfer', accountId, destinationId: reserve, date: entry.date,
    description: 'Float', amount: '2.00' })
  const rule = { action: 'schedule', accountId, description: 'Monthly fee', amount: '-1',
    date: '2024-01-31', interval: 1, unit: 'month', count: 2, endsOn: null } as const
  const schedule = await write(rule)
  await write({ action: 'postScheduled', scheduleId: schedule.resultId, expectedDate: '2024-01-31' })
  assert.equal((await inventory('schedules')).rows[0]?.nextDate, '2024-02-29')
  assert.equal((await inventory('accounts')).rows.find(r => r.id === accountId)?.amount, '15.95')
  assert.deepEqual((await inventory('reports')).rows.map(r => [r.currency, r.incoming, r.outgoing]), [['GBP', '0.00', '2.05']])
  assert.deepEqual((await inventory('transactions', other)).rows, [])

  const ledger = await inventory('transactions', actor, { accountId, until: '2024-01-15' })
  assert.equal(ledger.selectedAccount?.amount, '16.95')
  assert.equal(ledger.selectedAccount?.opening, '20.00')
  assert.equal(ledger.total, 2)
})

async function transferFixture(t: TestContext) {
  const book = await cashBook(t)
  const { actor, write, inventory } = book
  const accountId = (await write({ ...account, opening: { currency: 'GBP', amount: '18.95' } })).resultId
  const reserve = (await write({ ...account, name: 'Reserve', opening: { currency: 'GBP', amount: '0' } })).resultId
  const date = '2024-01-15'
  const transfer = await write({ action: 'transfer', accountId, destinationId: reserve, date, description: 'Float', amount: '2.00' })
  const readEntry = async (entryId: string) => {
    const item = (await inventory('transactions', actor, { entryId })).selectedEntry
    assert.ok(item)
    return item
  }
  const firstLeg = await readEntry(transfer.resultId)
  const secondId = firstLeg.transferEntryId
  assert.ok(secondId)
  const reverse = { action: 'reverseEntry', entryId: firstLeg.id, date: '2024-02-01', description: 'Wrong account' } as const
  return { ...book, accountId, reserve, date, firstLeg, secondId, readEntry, reverse }
}

dbTest('matched transfers refuse reversals on either side until the bank match is removed', async t => {
  const { actor, teamActor, write, inventory, accountId, reserve, date, firstLeg, secondId, readEntry, reverse } =
    await transferFixture(t)
  const other = await teamActor()
  const secondLeg = await readEntry(secondId)
  assert.equal(secondLeg.transferEntryId, firstLeg.id)
  assert.equal(secondLeg.accountId, reserve)
  assert.equal(secondLeg.amount, '2.00')
  await assert.rejects(inventory('transactions', actor, { accountId: reserve, entryId: firstLeg.id }), { code: 'not_found' })
  await assert.rejects(inventory('transactions', other, { accountId }), { code: 'not_found' })

  await write({ action: 'import', accountId: reserve, lines: [{ externalId: 'EXT-2', date,
    description: 'Float', amount: '2.00' }] })
  const transferLine = (await inventory('reconciliation', actor, { accountId: reserve })).rows[0]!
  await write({ action: 'match', lineId: transferLine.id, entryId: secondId, expectedEntryId: null })
  assert.equal((await readEntry(firstLeg.id)).canReverse, false)
  await assert.rejects(write(reverse), { code: 'matched_entry' })
  assert.equal((await readEntry(firstLeg.id)).reversedById, undefined)
  await write({ action: 'match', lineId: transferLine.id, entryId: null, expectedEntryId: secondId })
  await assert.rejects(write({ ...reverse, date: '2024-01-01' }), { code: 'invalid' })
})

dbTest('competing reversals post one offset to each transfer account and prevent rematching', async t => {
  const { actor, write, inventory, accountId, reserve, date, firstLeg, secondId, readEntry, reverse } =
    await transferFixture(t)
  await write({ action: 'entry', accountId, date: '2024-01-31', description: 'Fee', amount: '-1', supplierId: null, receiptId: null })
  await write({ action: 'import', accountId: reserve, lines: [{ externalId: 'EXT-2', date, description: 'Float', amount: '2.00' }] })
  const transferLine = (await inventory('reconciliation', actor, { accountId: reserve })).rows[0]!
  // Competing requests from the two sides can post only one paired reversal.
  const reverseKey = randomUUID(), secondKey = randomUUID()
  const commands = [reverse, { ...reverse, entryId: secondId }] as const
  const keys = [reverseKey, secondKey] as const
  const attempts = await Promise.allSettled(commands.map((command, index) => write(command, keys[index])))
  assert.equal(attempts.filter(item => item.status === 'fulfilled').length, 1)
  const successfulIndex = attempts.findIndex(item => item.status === 'fulfilled')
  const completed = attempts[successfulIndex]
  const command = commands[successfulIndex]
  assert.ok(completed?.status === 'fulfilled' && command)
  assert.equal((await write(command, keys[successfulIndex])).resultId, completed.value.resultId)
  const refused = attempts.find(item => item.status === 'rejected')
  assert.equal(refused?.reason.code, 'reversed_entry')

  const originalLeg = await readEntry(firstLeg.id)
  const offset = await readEntry(originalLeg.reversedById!)
  const offsetInReserve = await readEntry(offset.transferEntryId!)
  assert.equal(offset.reversesId, originalLeg.id)
  assert.equal(offsetInReserve.reversesId, secondId)
  assert.equal(offset.amount, '2.00')
  assert.equal(offsetInReserve.amount, '-2.00')
  await assert.rejects(write({ ...reverse, entryId: offset.id }), { code: 'reversed_entry' })
  await assert.rejects(write({ action: 'match', lineId: transferLine.id, entryId: secondId, expectedEntryId: null }),
    { code: 'reversed_entry' })
  const balances = (await inventory('accounts')).rows
  assert.equal(balances.find(r => r.id === accountId)?.amount, '17.95')
  assert.equal(balances.find(r => r.id === reserve)?.amount, '0.00')
  assert.equal((await inventory('transactions', actor, { accountId, until: '2024-01-15' })).selectedAccount?.amount, '16.95')
})

dbTest('cash reports retain reversed income up to its reversal date', async t => {
  const { actor, write, inventory } = await cashBook(t)
  const accountId = (await write(account)).resultId
  const entry = { action: 'entry', accountId, date: '2024-01-15', description: 'Expense', amount: '-2.05',
    supplierId: null, receiptId: null } as const
  await write(entry)
  const mistakenEntry = (await write({ ...entry, date: '2024-02-02', description: 'Mistaken income', amount: '4.25', receiptId: null })).resultId
  await write({ action: 'reverseEntry', description: 'Wrong amount', entryId: mistakenEntry, date: '2024-03-01' })
  assert.deepEqual((await inventory('reports', actor, { until: '2024-02-29' })).rows.map(r => [r.incoming, r.outgoing]),
    [['4.25', '2.05']])
  assert.deepEqual((await inventory('reports')).rows.map(r => [r.incoming, r.outgoing]), [['0.00', '2.05']])
})

dbTest('cash accounts require schedules to stop before archiving and can be reactivated', async t => {
  const { db, actor, teamActor, write, inventory } = await cashBook(t)
  const other = await teamActor()
  const accountId = (await write({ ...account, opening: { currency: 'GBP', amount: '18.95' } })).resultId
  const reserve = (await write({ ...account, name: 'Reserve' })).resultId
  const entry = { action: 'entry', accountId, date: '2024-01-15', amount: '-1.05', description: 'Paper', supplierId: null, receiptId: null } as const
  const rule = { action: 'schedule', accountId, description: 'Monthly fee', amount: '-1',
    date: '2024-01-31', interval: 1, unit: 'month', count: 2, endsOn: null } as const
  const schedule = await write(rule)
  await write({ action: 'postScheduled', scheduleId: schedule.resultId, expectedDate: '2024-01-31' })
  const rename = { action: 'renameAccount', accountId, expectedName: 'Till', name: 'Shop till' } as const
  await assert.rejects(saveFinanceCash(db, other, randomUUID(), rename), { code: 'not_found' })
  await write(rename)
  await assert.rejects(write({ action: 'renameAccount', accountId, expectedName: 'Till', name: 'Stale name' }), { code: 'conflict' })
  await assert.rejects(write({ action: 'archiveAccount', accountId }), { code: 'account_has_schedules' })
  await write({ action: 'stopSchedule', scheduleId: schedule.resultId,
    expectedDate: '2024-02-29', expectedRevision: 1 })
  await write({ action: 'archiveAccount', accountId })
  assert.equal((await inventory('accounts', actor, { activeOnly: 'true' })).rows.some(r => r.id === accountId), false)
  const archived = (await inventory('transactions', actor, { accountId })).selectedAccount
  assert.deepEqual([archived?.title, archived?.archived, archived?.amount], ['Shop till', true, '17.95'])
  await assert.rejects(write({ ...entry, receiptId: null }), { code: 'account_archived' })
  await assert.rejects(write({ action: 'transfer', accountId: reserve, destinationId: accountId, date: entry.date,
    description: 'Archived destination', amount: '1.00' }), { code: 'account_archived' })
  await write({ action: 'reactivateAccount', accountId })
  assert.equal((await inventory('accounts', actor, { activeOnly: 'true' })).rows.some(r => r.id === accountId), true)
  await write({ ...entry, receiptId: null, date: '2024-04-01' })
})

dbTest('cash balances preserve minor units for large three-decimal amounts', async t => {
  const { db, actor } = await cashBook(t)
  await checkCashBalancePrecision(db, actor)
})

dbTest('cash writes recheck a concurrent policy revocation at commit', async t => {
  const { db, actor, write } = await cashBook(t)
  const accountId = (await write(account)).resultId
  await checkCashWritePolicyFence(db, actor, accountId)
})

async function checkCashBalancePrecision(db: PrismaClient, actor: Parameters<typeof saveFinanceCash>[1]) {
  const write = (command: FinanceCashCommand) => saveFinanceCash(db, actor, randomUUID(), command)
  const { resultId: accountId } = await write({ action: 'account', name: 'Kuwaiti dinar account',
    date: '2024-01-01', opening: { amount: '0.001', currency: 'KWD' } })
  const entry = { action: 'entry', accountId, date: '2024-01-10', description: 'Deposit',
    amount: '499999999999999999.999', receiptId: null, supplierId: null } as const
  await write(entry)
  await write(entry)
  await write({ ...entry, date: '2024-01-11', amount: '-0.001', description: 'Fee' })

  const read = (area: FinanceCashArea, until: string) => readFinanceCash(db, actor,
    FinanceCashQuerySchema.parse({ area, accountId, until }))
  assert.equal((await read('accounts', '2023-12-31')).rows[0]?.amount, '0.000')
  assert.equal((await read('accounts', '2024-01-09')).rows[0]?.amount, '0.001')
  assert.equal((await read('accounts', '2024-01-10')).rows[0]?.amount, '999999999999999999.999')
  assert.equal((await read('transactions', '2024-01-11')).selectedAccount?.amount, '999999999999999999.998')
  assert.deepEqual((await read('reports', '2024-01-11')).rows.map(row => [row.incoming, row.outgoing, row.amount]),
    [['999999999999999999.998', '0.001', '999999999999999999.997']])
}

async function checkCashWritePolicyFence(db: PrismaClient, actor: Parameters<typeof saveFinanceCash>[1],
  accountId: string) {
  const { organizationId, teamId } = actor.tenant
  assert.ok(teamId)
  const key = randomUUID()
  const ready = fenceGate(), resume = fenceGate(), changed = fenceGate()
  let pid = 0
  const fenced = fenceTransactionBoundary(db, {
    afterRead: async tx => {
      pid = await backendPid(tx)
      ready.release()
      await resume.promise
    },
    afterCommit: async () => { await changed.promise },
  })
  const pending = saveFinanceCash(fenced, actor, key, { action: 'createTemplate', name: 'Cash policy fence',
    kind: 'expense', accountId, description: 'Test policy revocation' })
  const refused = assert.rejects(pending, { reason: 'policy_denied' })
  await waitForFenceEntry(ready, pending)
  const actorId = actor.actor.actorId
  const deny = createPolicyRule(db, {
    organizationId, scope: 'team', scopeId: teamId, action: 'create', resourceType: 'finance_cash',
    effect: 'deny', createdBy: actorId, bindings: [{ actorType: 'user', actorId }],
  }).finally(changed.release)
  try { await waitForFenceBlocker(db, pid) } finally { resume.release() }
  await deny
  await refused
  const book = await db.financeCashBook.findUniqueOrThrow({
    where: { organizationId_teamId_entityKey: { organizationId, teamId, entityKey: 'default' } },
  })
  assert.equal(await db.financeCashMutation.count({ where: { bookId: book.id, key } }), 1)
}


dbTest('a supplier XML receipt retains its bytes and original metadata under the selected team', async t => {
  const { write, db, scope, teamActor, receiptFiles } = await cashBook(t)
  const xml = Buffer.from('\ufeff<?xml version="1.0"?>\r\n<Invoice><ID>F-01</ID></Invoice>\r\n')
  const source = { filename: 'F-01.xml', mime: 'application/xml' as const, original: xml.toString('base64') }
  const { resultId } = await write({ action: 'receipt', date: '2024-02-28', label: 'Invoice F-01',
    money: { currency: 'GBP', amount: '115.30' }, supplierId: null, ...source })
  assert.deepEqual(await readCashReceiptOriginal(db, scope, resultId, receiptFiles.files),
    { filename: source.filename, mime: source.mime, original: xml })
  const other = await teamActor()
  await assert.rejects(readCashReceiptOriginal(db, { ...scope, teamId: other.tenant.teamId! },
    resultId, receiptFiles.files))
  assert.throws(() => receiptBytes({ ...source, original: Buffer.from('wrong').toString('base64') }))
  assert.throws(() => receiptBytes({ ...source, filename: '../F-01.xml' }))
})
