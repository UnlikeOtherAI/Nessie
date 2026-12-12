import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { FinanceCashQuerySchema, type FinanceCashArea } from '@nessie/schemas/finance-cash'
import { saveFinanceCash, readFinanceCash } from '../src/services/finance-cash/service.js'
import { account, cashBook, closeQuietAccount, dbTest } from './finance-cash-book.fixture.js'

dbTest('cash transfer templates respect team access, revisions and archiving', async t => {
  const { actor, teamActor, write, inventory } = await cashBook(t)
  const other = await teamActor()
  const accountId = (await write(account)).resultId
  const destinationId = (await write({ ...account, name: 'Yen account', opening: { amount: '100', currency: 'JPY' } })).resultId
  const read = (area: FinanceCashArea, filters = {}, viewer = actor) => inventory(area, viewer, filters)
  const draft = { name: 'Yen transfer', description: 'Monthly allocation', kind: 'transfer' as const,
    accountId, destinationId }
  const created = await write({ action: 'createTemplate', ...draft })
  const templateId = created.resultId
  const [saved] = (await read('templates', { templateId })).rows
  assert.equal(saved?.amount, undefined)
  assert.equal(saved?.destinationCurrency, 'JPY')
  await assert.rejects(read('templates', { templateId }, other), { code: 'not_found' })
  await write({ action: 'editTemplate', ...draft, name: 'Account top-up', amount: '10', templateId, expectedRevision: 1 })
  await assert.rejects(write({ action: 'archiveTemplate', templateId, expectedRevision: 1 }), { code: 'conflict' })
  assert.deepEqual((await read('templates', { search: 'top-up' })).rows.map(row => row.title), ['Account top-up'])

  await write({ action: 'archiveTemplate', templateId, expectedRevision: 2 })
  assert.deepEqual((await read('templates')).rows, [])
  assert.equal((await read('templates', { templateId })).rows[0]?.archived, true)
})

dbTest('scheduled transfers refuse a closed destination and reverse all posted legs and fees', async t => {
  const { actor, write, inventory } = await cashBook(t)
  const accountId = (await write(account)).resultId
  const { accountId: destinationId, closedDate } = await closeQuietAccount(write)
  const read = (area: FinanceCashArea, filters = {}) => inventory(area, actor, filters)
  // A destination's closed period blocks every leg and leaves the occurrence due.
  const recurring = { action: 'schedule' as const, accountId, destinationId, description: 'Monthly allocation',
    amount: '10', receivedAmount: '1500', feeAmount: '1.25', interval: 1, unit: 'day' as const, count: 1, endsOn: null }
  await assert.rejects(write({ ...recurring, receivedAmount: undefined, date: closedDate }), { code: 'invalid' })
  const blocked = await write({ ...recurring, date: closedDate })
  await assert.rejects(write({ action: 'postScheduled', scheduleId: blocked.resultId, expectedDate: closedDate }),
    { code: 'closed_period' })
  const due = await read('schedules', { scheduleId: blocked.resultId })
  assert.equal(due.scheduleHistory?.total, 0)
  assert.equal(due.rows[0]?.nextDate, closedDate)
  await write({ action: 'stopSchedule', scheduleId: blocked.resultId, expectedDate: closedDate })

  const date = '2024-08-15'
  const scheduleId = (await write({ ...recurring, date })).resultId
  await assert.rejects(write({ action: 'archiveAccount', accountId: destinationId }), { code: 'account_has_schedules' })
  const post = { action: 'postScheduled' as const, scheduleId, expectedDate: date,
    correction: { amount: '10.50', receivedAmount: '1600', feeAmount: '1.50', description: 'Monthly allocation' } }
  const key = randomUUID()
  const [first, again] = await Promise.all([write(post, key), write(post, key)])
  assert.equal(first.resultId, again.resultId)
  const readMovement = async (entryId: string) => (await read('transactions', { entryId })).selectedEntry!
  const source = await readMovement(first.resultId)
  const [target, fee] = await Promise.all([readMovement(source.transferEntryId!), readMovement(source.transferFeeId!)])
  assert.deepEqual([source.amount, target.amount, fee.amount], ['-10.50', '1600', '-1.50'])
  assert.deepEqual([source.scheduleId, target.scheduleId, fee.scheduleId], [scheduleId, scheduleId, scheduleId])
  const detail = await read('schedules', { scheduleId })
  assert.equal(detail.scheduleHistory?.total, 1)
  assert.equal(detail.scheduleHistory?.rows[0]?.entryId, source.id)
  assert.equal(fee.transferFeeForId, source.id)
  const report = async () => (await read('reports', { since: date })).rows.find(row => row.currency === 'GBP')
  assert.equal((await report())?.outgoing, '1.50')
  const undo = await write({ action: 'reverseEntry', entryId: target.id, date, description: 'Wrong transfer' })
  assert.equal((await readMovement(undo.resultId)).amount, '-1600')
  assert.equal((await readMovement((await readMovement(fee.id)).reversedById!)).amount, '1.50')
  assert.equal((await report())?.outgoing, '0.00')
})

dbTest('cash schedules reject stale revisions and record a corrected posting once', async t => {
  const { db, actor, teamActor, write, inventory } = await cashBook(t)
  const other = await teamActor()
  const accountId = (await write(account)).resultId
  const { resultId: scheduleId } = await write({ action: 'schedule', accountId, description: 'Reserve fees', amount: '-1',
    date: '2024-01-31', interval: 1, unit: 'month', count: 2, endsOn: null })
  await write({ action: 'postScheduled', scheduleId, expectedDate: '2024-01-31' })
  const read = (target = scheduleId, viewer = actor) => inventory('schedules', viewer, { scheduleId: target })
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
})

dbTest('cash schedules skip short months and retain the history of missed dates', async t => {
  const { actor, write, inventory } = await cashBook(t)
  const accountId = (await write(account)).resultId
  const read = (scheduleId: string) => inventory('schedules', actor, { scheduleId })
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
})
