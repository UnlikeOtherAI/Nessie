import assert from 'node:assert/strict'
import test from 'node:test'
import { FinanceCashPageSchema, type FinanceCashRow } from '@nessie/schemas/finance-cash'
import { cashCommand } from '../src/facades/finance-cash/commands'
import { cashTemplateDetail, cashTemplateValues } from '../src/facades/finance-cash/template-presentation'
import { cashFormModel } from '../src/facades/finance-cash/form'
import { scheduleDetailModel, scheduleFormPreview, scheduleFormValues, scheduleInventoryModel } from '../src/facades/finance-cash/schedule-presentation'

const id = '8d4130bc-d699-4cd2-942d-8d65791f3e7d'
const entryId = '28b2d9cd-8cbe-415d-96ad-d375cddbbf94'
const text = (key: string) => key
const due = { id, title: 'Rent', account: 'Current', nextDate: '2026-02-28', currency: 'GBP', amount: '-120.00',
  unit: 'month', interval: 1, schedule: { state: 'active', revision: 3, startsOn: '2026-01-31', endsOn: null,
    remaining: 2, today: '2026-02-28', shortMonth: 'lastDay', timeZone: 'UTC', nextDates: ['2026-02-28', '2026-03-31'] } } satisfies FinanceCashRow

function page(row: FinanceCashRow, write = true) {
  return FinanceCashPageSchema.parse({ organizationId: id, teamId: id, area: 'schedules',
    read: true, write, reconcile: false, preferredCurrency: 'GBP', page: 1, total: 1, rows: [row],
    scheduleHistory: { rows: [
      { date: '2026-01-31', title: 'Rent', status: 'posted', amount: '-100.00', currency: 'GBP', entryId },
      { date: '2025-12-31', title: 'Rent', status: 'skipped', amount: '-100.00', currency: 'GBP', entryId: null },
    ], total: 2 } })
}

test('shows due status, upcoming dates and links only recorded occurrences', () => {
  const inventory = scheduleInventoryModel(page(due), 'en-GB', text)
  assert.ok(inventory.table.rows[0]?.cells.includes('cash.schedule.due'))
  const detail = scheduleDetailModel(page(due), 'en-GB', text)
  assert.deepEqual(detail?.actions.map(action => action.id),
    ['postScheduled', 'skipSchedule', 'editSchedule', 'pauseSchedule', 'stopSchedule'])
  assert.deepEqual(detail?.transactionPaths, { '2026-01-31': '/finance/live/cash/transactions/' + entryId })
  assert.deepEqual(scheduleDetailModel(page(due, false), 'en-GB', text)?.actions, [])
  const future = { ...due, schedule: { ...due.schedule, today: '2026-02-27' } }
  assert.equal(scheduleDetailModel(page(future), 'en-GB', text)?.actions.some(action => action.id === 'postScheduled'), false)
  const paused = { ...due, schedule: { ...due.schedule, state: 'paused' as const } }
  assert.deepEqual(scheduleDetailModel(page(paused), 'en-GB', text)?.actions.map(action => action.id),
    ['resumeSchedule', 'editSchedule', 'stopSchedule'])
})

test('schedule preview keeps the original day and posting an edited due amount fences the revision', async () => {
  const values = scheduleFormValues('editSchedule', due)
  const preview = scheduleFormPreview('editSchedule', { ...values, interval: '2' }, 'en-GB', text, due)
  assert.equal(preview?.facts[0]?.value, '28 Feb 2026 · 30 Apr 2026')
  assert.equal(scheduleFormPreview('editSchedule', { ...values, endRule: 'date', endsOn: '2026-01-01' }, 'en-GB', text, due), undefined)
  const resume = cashFormModel('resumeSchedule', { missed: 'review' }, text, {
    ...due, schedule: { ...due.schedule, today: '2026-03-01', state: 'paused' },
  })
  assert.deepEqual(resume.fields[0]?.options.map(option => option.id), ['review', 'skip'])
  const edited = { ...scheduleFormValues('postScheduled', due), amount: '-135.20' }
  assert.deepEqual(await cashCommand('postScheduled', edited, due), { action: 'postScheduled', scheduleId: id,
    expectedDate: '2026-02-28', expectedRevision: 3, correction: { description: 'Rent', amount: '-135.20' } })
})


test('a transfer template seeds a fresh draft with exact amounts entered independently', async () => {
  const row: FinanceCashRow = { id, accountId: id, title: 'Top-up', account: 'Current', currency: 'GBP',
    transferAccount: 'Euro reserve', destinationId: entryId, destinationCurrency: 'EUR',
    template: { kind: 'transfer', revision: 2, description: 'Monthly allocation', unavailable: false } }
  const values = cashTemplateValues(row)
  assert.equal(values.amount, '')
  assert.equal(values.date, undefined)
  assert.equal(values.receivedAmount, undefined)
  assert.equal(values.feeAmount, undefined)
  assert.deepEqual(cashTemplateDetail(row, true, 'en-GB', text)?.actions.map(action => action.id),
    ['use', 'editTemplate', 'archiveTemplate'])
  assert.deepEqual(cashTemplateDetail({ ...row, archived: true }, true, 'en-GB', text)?.actions, [])
  const model = cashFormModel('transfer', values, text, undefined, undefined,
    { sourceCurrency: 'GBP', destinationCurrency: 'EUR', fromTemplate: true })
  assert.equal(model.fields.find(field => field.id === 'receivedAmount')?.required, true)
  assert.equal(model.fields.find(field => field.id === 'feeAmount')?.required, false)
  assert.deepEqual(await cashCommand('transfer', { ...values, date: '2026-11-26', amount: '10',
    receivedAmount: '12', feeAmount: '0.50' }), {
    action: 'transfer', accountId: id, destinationId: entryId, amount: '10', receivedAmount: '12',
    description: 'Monthly allocation', date: '2026-11-26', feeAmount: '0.50',
  })
})
