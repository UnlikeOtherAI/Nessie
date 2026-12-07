import assert from 'node:assert/strict'
import test from 'node:test'
import { runGuidance } from '../src/facades/finance-payroll/run-guidance.ts'
import type { PayrollDetail } from '@nessie/schemas/finance-payroll-records'

test('pay-run guidance names the next actor without granting approval or completion', () => {
  const draft = { status: 'draft' as const, entries: [{}] as PayrollDetail['entries'], canApprove: false }
  assert.equal(runGuidance(draft, ['entry'], true), 'prepare')
  assert.equal(runGuidance(draft, [], true), 'waitPrepare')
  assert.equal(runGuidance({ ...draft, needsOtherApprover: true }, ['approve'], false), 'otherApprover')
  assert.equal(runGuidance({ ...draft, canApprove: true }, ['approve'], false), 'approve')
  assert.equal(runGuidance({ ...draft, entries: [], canApprove: true }, ['approve'], false), 'approve')
  assert.equal(runGuidance({ ...draft, canApprove: true }, [], false), 'waitApprove')
  assert.equal(runGuidance({ ...draft, status: 'approved' }, ['finalize'], false), 'finish')
  assert.equal(runGuidance({ ...draft, status: 'approved' }, ['approve'], false), 'waitFinish')
  assert.equal(runGuidance({ ...draft, status: 'finalized' }, [], false), 'finished')
})
