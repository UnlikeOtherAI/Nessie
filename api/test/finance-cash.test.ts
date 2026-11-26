import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { FinanceCashQuerySchema, type FinanceCashCommand, type FinanceCashArea } from '@nessie/schemas/finance-cash'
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
    const inventory = (area: FinanceCashArea, viewer = actor, filters: Record<string, string> = {}) =>
      readFinanceCash(db, viewer, FinanceCashQuerySchema.parse({ ...filters, area }))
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
    await assert.rejects(write({ action: 'reverseEntry', entryId: movement.resultId, date: entry.date,
      description: 'Receipt-linked expense' }), { code: 'conflict' })
    assert.deepEqual(Buffer.from((await db.financeCashReceipt.findUniqueOrThrow({ where: { id: receipt.resultId } })).original), original)
    const transfer = await write({ action: 'transfer', accountId, destinationId: reserve, date: entry.date,
      description: 'Float', amount: '2.00' })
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

    const ledger = await inventory('transactions', actor, { accountId, until: '2024-01-15' })
    assert.equal(ledger.selectedAccount?.amount, '16.95')
    assert.equal(ledger.selectedAccount?.opening, '20.00')
    assert.equal(ledger.total, 2)
    const readEntry = async (entryId: string) => {
      const item = (await inventory('transactions', actor, { entryId })).selectedEntry
      assert.ok(item)
      return item
    }
    const firstLeg = await readEntry(transfer.resultId)
    const secondId = firstLeg.transferEntryId
    assert.ok(secondId)
    const secondLeg = await readEntry(secondId)
    assert.equal(secondLeg.transferEntryId, firstLeg.id)
    assert.equal(secondLeg.accountId, reserve)
    assert.equal(secondLeg.amount, '2.00')
    await assert.rejects(inventory('transactions', actor, { accountId: reserve, entryId: firstLeg.id }), { code: 'not_found' })
    await assert.rejects(inventory('transactions', other, { accountId }), { code: 'not_found' })

    await write({ action: 'import', accountId: reserve, lines: [{ externalId: 'EXT-2', date: entry.date,
      description: 'Float', amount: '2.00' }] })
    const transferLine = (await inventory('reconciliation', actor, { accountId: reserve })).rows[0]!
    await write({ action: 'match', lineId: transferLine.id, entryId: secondId, expectedEntryId: null })
    const reverse = { action: 'reverseEntry', entryId: firstLeg.id, date: '2024-02-01', description: 'Wrong account' } as const
    assert.equal((await readEntry(firstLeg.id)).canReverse, false)
    await assert.rejects(write(reverse), { code: 'matched_entry' })
    assert.equal((await readEntry(firstLeg.id)).reversedById, undefined)
    await write({ action: 'match', lineId: transferLine.id, entryId: null, expectedEntryId: secondId })
    await assert.rejects(write({ ...reverse, date: '2024-01-01' }), { code: 'invalid' })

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
    assert.equal((await inventory('accounts')).rows.find(r => r.id === accountId)?.amount, '17.95')
    assert.equal((await inventory('accounts')).rows.find(r => r.id === reserve)?.amount, '0.00')
    assert.equal((await inventory('transactions', actor, { accountId, until: '2024-01-15' })).selectedAccount?.amount, '16.95')

    const mistakenEntry = (await write({ ...entry, date: '2024-02-02', description: 'Mistaken income', amount: '4.25', receiptId: null })).resultId
    await write({ ...reverse, entryId: mistakenEntry, date: '2024-03-01' })
    assert.deepEqual((await inventory('reports', actor, { until: '2024-02-29' })).rows.map(r => [r.incoming, r.outgoing]),
      [['4.25', '2.05']])
    assert.deepEqual((await inventory('reports')).rows.map(r => [r.incoming, r.outgoing]), [['0.00', '2.05']])

    const rename = { action: 'renameAccount', accountId, expectedName: 'Till', name: 'Shop till' } as const
    await assert.rejects(saveFinanceCash(db, other, randomUUID(), rename), { code: 'not_found' })
    await write(rename)
    await assert.rejects(write({ action: 'renameAccount', accountId, expectedName: 'Till', name: 'Stale name' }), { code: 'conflict' })
    await assert.rejects(write({ action: 'archiveAccount', accountId }), { code: 'account_has_schedules' })
    await write({ action: 'stopSchedule', scheduleId: schedule.resultId, expectedDate: '2024-02-29' })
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
    await db.teamMember.deleteMany({ where: { teamId: actor.tenant.teamId, userId: user.id } })
    await assert.rejects(inventory('receipts'), { statusCode: 404 })
  } finally {
    // The foreign keys intentionally retain accounting history until explicit teardown.
    const book = { organizationId: org.id }
    const bookIds = (await db.financeCashBook.findMany({ where: book, select: { id: true } })).map(b => b.id)
    const byBook = { bookId: { in: bookIds } }
    try {
      await db.financeCashStatementLine.deleteMany({ where: byBook })
      await db.financeCashEntry.deleteMany({ where: { ...byBook, reversesId: { not: null } } })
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
