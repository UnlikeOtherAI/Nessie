import assert from 'node:assert/strict'
import test from 'node:test'
import { newCustomerDebits, projectCustomerBilling } from './billing.mjs'

const capability = { scope: { userId: 'user_viewer', organisationId: 'org_one', teamId: 'team_one' } }
const entry = (id, overrides = {}) => ({ id, occurred_at: '2026-10-20T20:01:00Z', kind: 'usage_settlement',
  direction: 'debit', service: { identifier: 'nessie', name: 'PRIVATE_SERVICE_LABEL' },
  attribution: { kind: 'user', user_id: 'user_viewer', display_name: 'PRIVATE_NAME' },
  credits: { credits: '0.123', display: 'PRIVATE_DISPLAY' }, label: 'PRIVATE_LABEL', detail: 'PRIVATE_DETAIL', ...overrides })
const view = (entries) => ({ subject: { user_id: 'user_viewer', organisation_id: 'org_one', team_id: 'team_one' },
  credit_account_id: 'account_one', generated_at: '2026-10-20T20:00:00Z',
  billing_status: { settlement_state: 'current', message: 'PRIVATE_MESSAGE' }, recent_entries: entries,
  funding_policy: { private: 'PRIVATE_PAYMENT' } })

test('customer receipt retains actual debit identifiers/amounts and omits profile and payment fields', () => {
  const projected = projectCustomerBilling(capability, view([entry('debit_one')]))
  assert.equal(projected.receipt.entries[0].credits, '0.123')
  assert.equal(projected.receipt.entries[0].id, 'debit_one')
  assert.equal(projected.receipt.entries[0].attribution, 'viewer')
  assert.equal(JSON.stringify(projected.receipt).includes('PRIVATE'), false)
  assert.equal(JSON.stringify(projected.receipt).includes('user_viewer'), false)
  assert.equal(projected.receipt.selectedSubjectMatches, true)
})

test('team aggregate is explicit, other users/services and top-ups cannot become this evaluation debit', () => {
  const projected = projectCustomerBilling(capability, view([entry('aggregate', { attribution: { kind: 'team_aggregate' } }),
    entry('other', { attribution: { kind: 'user', user_id: 'user_other' } }),
    entry('other_service', { service: { identifier: 'other' } }), entry('top_up', { kind: 'top_up' })]))
  assert.deepEqual(projected.receipt.entries.map((item) => [item.id, item.attribution]), [['aggregate', 'team_aggregate']])
})

test('fresh new settlement IDs replace ambiguous balance subtraction and preserve pending state', () => {
  const before = projectCustomerBilling(capability, view([entry('old')])).receipt
  const next = view([entry('old'), entry('new'), entry('late_old', { occurred_at: '2026-10-20T19:00:00Z' })])
  next.billing_status.settlement_state = 'pending_reconciliation'
  const after = projectCustomerBilling(capability, next).receipt
  assert.equal(after.settlementState, 'pending_reconciliation')
  assert.deepEqual(newCustomerDebits(before, after).map((item) => item.id), ['new'])
  assert.throws(() => newCustomerDebits(before, { ...after, creditAccountId: 'other' }), /BILLING_ACCOUNT_CHANGED/)
})

test('scope drift and malformed monetary metadata refuse without disclosing the response', () => {
  const wrong = view([])
  wrong.subject.team_id = 'team_other'
  assert.throws(() => projectCustomerBilling(capability, wrong), /BILLING_PROJECTION_INVALID/)
  assert.throws(() => projectCustomerBilling(capability, view([]), { ...capability.scope, userId: 'user_other' }),
    /BILLING_SELECTED_TEAM_CHANGED/)
  assert.throws(() => projectCustomerBilling(capability, view([entry('bad', { credits: { credits: 'PRIVATE_BAD_AMOUNT' } })])),
    (error) => error.code === 'BILLING_PROJECTION_INVALID' && error.message === 'BILLING_PROJECTION_INVALID')
})
