import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { cashBusinessDate, FinanceCashQuerySchema, type FinanceCashCommand, type FinanceCashArea } from '@nessie/schemas/finance-cash'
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
  assert.equal(dayString(nextCashDate(start, start, 'month', 1, 'skip')), '2024-03-31')
  const instant = new Date('2026-11-26T01:00:00.000Z')
  assert.equal(cashBusinessDate(instant, 'America/New_York'), '2026-11-25')
  assert.equal(cashBusinessDate(instant, 'Europe/Prague'), '2026-11-26')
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
    await checkScheduleLifecycle(db, actor, other, accountId, schedule.resultId)
    assert.deepEqual((await inventory('transactions', other)).rows, [])
    await db.teamMember.deleteMany({ where: { teamId: actor.tenant.teamId, userId: user.id } })
    await assert.rejects(inventory('receipts'), { statusCode: 404 })
  } finally {
    // The foreign keys intentionally retain accounting history until explicit teardown.
    const book = { organizationId: org.id }
    const bookIds = (await db.financeCashBook.findMany({ where: book, select: { id: true } })).map(b => b.id)
    const byBook = { bookId: { in: bookIds } }
    try {
      await db.financeCashStatementLine.deleteMany({ where: byBook })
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

async function checkScheduleLifecycle(db: PrismaClient, actor: Parameters<typeof saveFinanceCash>[1],
  other: Parameters<typeof saveFinanceCash>[1], accountId: string, scheduleId: string) {
  const read = (target = scheduleId, viewer = actor) => readFinanceCash(db, viewer,
    FinanceCashQuerySchema.parse({ area: 'schedules', scheduleId: target }))
  const write = (command: FinanceCashCommand, key = randomUUID()) => saveFinanceCash(db, actor, key, command)
  const pending = { scheduleId, expectedDate: '2024-02-29', expectedRevision: 1 }
  assert.deepEqual((await read()).rows[0]?.schedule?.nextDates, ['2024-02-29'])
  assert.deepEqual((await read()).scheduleHistory?.rows.map(row => [row.date, row.status]), [['2024-01-31', 'posted']])
  await assert.rejects(read(scheduleId, other), { code: 'not_found' })
  await assert.rejects(saveFinanceCash(db, other, randomUUID(), { action: 'pauseSchedule', ...pending }), { code: 'not_found' })

  await write({ action: 'pauseSchedule', ...pending })
  assert.equal((await read()).rows[0]?.schedule?.state, 'paused')
  await assert.rejects(write({ action: 'postScheduled', ...pending, expectedRevision: 2 }), { code: 'conflict' })
  await write({ action: 'resumeSchedule', ...pending, expectedRevision: 2, missed: 'review' })
  await assert.rejects(write({ action: 'postScheduled', ...pending }), { code: 'conflict' })

  const post = { action: 'postScheduled', ...pending, expectedRevision: 3,
    correction: { amount: '-2.35', description: 'February fee correction' } } as const
  const key = randomUUID()
  const [first, replay] = await Promise.all([write(post, key), write(post, key)])
  assert.equal(first.resultId, replay.resultId)
  await assert.rejects(write(post), { code: 'conflict' })
  const completed = await read()
  assert.equal(completed.rows[0]?.schedule?.state, 'completed')
  assert.equal(completed.rows[0]?.nextDate, null)
  assert.deepEqual(completed.scheduleHistory?.rows[0], { date: '2024-02-29', status: 'posted',
    title: 'February fee correction', amount: '-2.35', currency: 'GBP', entryId: first.resultId })
  const transactions = await readFinanceCash(db, actor, FinanceCashQuerySchema.parse({ area: 'transactions', scheduleId }))
  assert.deepEqual(transactions.rows.map(row => [row.scheduleId, row.amount]), [[scheduleId, '-2.35'], [scheduleId, '-1.00']])

  const rule = { action: 'schedule', accountId, description: 'Future fee', amount: '-3.00',
    date: '2999-01-31', unit: 'month', interval: 1, count: null, endsOn: '2999-05-31', timeZone: 'Europe/Prague' } as const
  const future = (await write(rule)).resultId
  const fence = { scheduleId: future, expectedDate: rule.date, expectedRevision: 0 }
  await assert.rejects(write({ action: 'postScheduled', ...fence }), { code: 'invalid' })
  const edit = { date: rule.date, description: rule.description, amount: rule.amount, unit: rule.unit,
    interval: rule.interval, endsOn: rule.endsOn, count: rule.count, timeZone: rule.timeZone }
  await write({ ...edit, ...fence, action: 'editSchedule', shortMonth: 'skip' })
  assert.deepEqual((await read(future)).rows[0]?.schedule?.nextDates, ['2999-01-31', '2999-03-31', '2999-05-31'])
  await assert.rejects(write({ action: 'pauseSchedule', ...fence }), { code: 'conflict' })
  await write({ action: 'skipSchedule', ...fence, expectedRevision: 1 })
  assert.equal((await read(future)).scheduleHistory?.rows[0]?.status, 'skipped')
  await assert.rejects(write({ ...edit, action: 'editSchedule', scheduleId: future, expectedDate: '2999-03-31',
    expectedRevision: 2 }), { code: 'conflict' })
  await write({ action: 'stopSchedule', scheduleId: future, expectedDate: '2999-03-31', expectedRevision: 2 })
  assert.equal((await read(future)).rows[0]?.schedule?.state, 'cancelled')

  const missed = (await write({ ...rule, date: '2024-03-01', count: 2, endsOn: null })).resultId
  await write({ action: 'pauseSchedule', scheduleId: missed, expectedDate: '2024-03-01', expectedRevision: 0 })
  await write({ action: 'resumeSchedule', scheduleId: missed, expectedDate: '2024-03-01', expectedRevision: 1, missed: 'skip' })
  const skipped = await read(missed)
  assert.equal(skipped.rows[0]?.schedule?.state, 'completed')
  assert.deepEqual(skipped.scheduleHistory?.rows.map(row => [row.date, row.status, row.entryId]),
    [['2024-04-01', 'skipped', null], ['2024-03-01', 'skipped', null]])
}
