import assert from 'node:assert/strict'
import test from 'node:test'
import { ledgerCloseEvidence, ledgerJournalForm, ledgerProposalPresentation, ledgerRecordForm, ledgerSubmit } from '../src/facades/finance-ledger-presentation'

const t = (key: string) => key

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
