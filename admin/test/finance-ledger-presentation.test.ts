import assert from 'node:assert/strict'
import test from 'node:test'
import { ledgerChartTable, ledgerCloseEvidence, ledgerHistoryTable, ledgerJournalForm,
  ledgerProposalPresentation, ledgerRecordForm, ledgerSubmit } from '../src/facades/finance-ledger-presentation'

const t = (key: string) => key

test('chart and history rows carry their account, journal doorway and recorded close details', () => {
  const account = { id: 'expenses', code: '5000', name: 'Office supplies', kind: 'expense' as const }
  const chart = ledgerChartTable([account], t)
  assert.deepEqual(chart.rows[0], { id: 'expenses', cells: ['5000', 'Office supplies', 'ledger.expense'], openLabel: 'ledger.accountHistory' })
  const common = { sequence: '1', actorId: 'reviewer', recordedAt: '2026-02-28T12:30:00Z',
    account: null, reversesId: null, closeCoverage: null, date: null, memo: null, journalKind: null }
  const history = ledgerHistoryTable([
    { ...common, id: 'new-account', action: 'account', account },
    { ...common, id: 'posting', action: 'post', journalKind: 'manual', memo: 'Paper' },
    { ...common, id: 'reversal', action: 'reverse', journalKind: 'reversal' },
    { ...common, id: 'period-close', action: 'close', date: '2026-02-28', memo: 'February',
      closeCoverage: { pending: 2, from: '2026-02-01', until: '2026-02-28', hash: 'a'.repeat(64) } },
  ], 'en-GB', (key, values) => values ? [values.count, values.from, values.until].join(' / ') : key)
  assert.deepEqual(history.rows.map(row => row.openLabel), [undefined, 'ledger.viewJournal', 'ledger.viewJournal', undefined])
  assert.equal(history.rows[0]?.cells[0], 'ledger.account · Office supplies')
  assert.equal(history.rows[1]?.cells[0], 'ledger.manual · Paper')
  assert.deepEqual(history.rows[3]?.cells, [
    'ledger.close · February\n2 / 2026-02-01 / 2026-02-28', '2026-02-28', new Date(common.recordedAt).toLocaleString('en-GB'), 'reviewer',
  ])
})

test('ledger form presenters retain draft values and accounting field order', () => {
  const setup = ledgerRecordForm('setup', { values: new Map([['currency', 'GBP']]), today: '2026-11-27' }, t)
  assert.deepEqual(setup.form.fields.map(field => [field.id, field.value]), [
    ['currency', 'GBP'], ['opensOn', '2026-11-27'],
  ])
  const posting = ledgerJournalForm({
    values: new Map([['amount-4', '12.30'], ['memo', 'Opening']]), lines: [4, 5], accounts: [],
    today: '2026-11-27', currency: 'GBP', aliases: [], counterpart: '', priorPeriod: false,
  }, t)
  assert.deepEqual(posting.form.fields.map(field => field.id), [
    'kind', 'date', 'memo', 'account-4', 'side-4', 'amount-4', 'account-5', 'side-5', 'amount-5',
  ])
  assert.deepEqual(posting.lines.map(line => line.fields.slice(1).map(field => field.value)),
    [['debit', '12.30'], ['credit', '']])
  assert.equal(posting.lines[0]?.remove, undefined)
  assert.equal(posting.add?.id, 'add')
  assert.equal(ledgerSubmit('Close', false, false, '', t).action.disabled, true)
  assert.equal(ledgerSubmit('Close', false, true, '', t).action.disabled, false)
})

test('period close acknowledgement belongs to the displayed coverage revision', () => {
  const review = { from: '2026-01-01', until: '2026-01-31', pending: 2, hash: 'reviewed' }
  assert.equal(ledgerCloseEvidence(review, 'stale', t).acknowledgement?.checked, false)
  assert.equal(ledgerCloseEvidence(review, 'reviewed', t).acknowledgement?.checked, true)
  assert.equal(ledgerCloseEvidence({ ...review, pending: 0 }, undefined, t).acknowledgement, undefined)
})

test('pending close proposals require the close grant and keep decline available', () => {
  const hash = 'a'.repeat(64)
  const review = {
    command: { action: 'close' as const, date: '2026-01-31', memo: 'January',
      expectedThroughSequence: '42', expectedSourceCoverage: hash },
    book: null, lines: [], sourceSnapshotHash: null,
    closeCoverage: { from: '2026-01-01', until: '2026-01-31', pending: 3, hash },
  }
  const access = { canDecide: true, canWrite: true, canClose: false }
  const model = ledgerProposalPresentation({ status: 'pending', review }, access, t, t, t)
  assert.deepEqual(model.actions.map(action => [action.id, action.disabled]), [['approved', true], ['declined', false]])
  assert.equal(model.coverage, 'ledger.closeCoverage')
  assert.deepEqual(ledgerProposalPresentation({ status: 'completed', review }, access, t, t, t).actions, [])
})
