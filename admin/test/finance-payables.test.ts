import assert from 'node:assert/strict'
import test from 'node:test'
import { payableCommand, payableFormModel, type PayableEditor } from '../src/facades/finance-payables/form'
import { payableWorkspaceModel } from '../src/facades/finance-payables/model'

const id = '00000000-0000-4000-8000-000000000001'
const accountId = '00000000-0000-4000-8000-000000000002'
const bill = { id, reference: 'Paper supply', issuedOn: '2026-01-01', dueOn: '2026-02-01',
  sourceReceiptId: null, revision: 4, voidedOn: null, canVoid: false, total: { currency: 'KWD', amount: '10.005' },
  due: { currency: 'KWD', amount: '1.005' }, adjustments: [], adjustmentCount: 0 } as const
const t = (key: string) => key

test('payable catalogue describes supplier bill, payment, credit and reversal inputs', () => {
  const create = payableFormModel({ action: 'bill' }, { date: bill.issuedOn, currency: 'JPY' }, t)
  assert.equal(create.fields.find(field => field.id === 'dueOn')?.minDate, bill.issuedOn)
  assert.equal(create.fields.find(field => field.id === 'amount')?.decimalPlaces, 0)
  assert.equal(create.fields.find(field => field.id === 'sourceReceiptId')?.required, false)

  const payment: PayableEditor = { action: 'payment', bill: { ...bill, adjustments: [] } }
  const fields = payableFormModel(payment, {}, t).fields
  assert.deepEqual(fields.map(field => field.id), ['reference', 'date', 'amount', 'accountId'])
  assert.equal(fields.find(field => field.id === 'accountId')?.currency, 'KWD')
  assert.equal(fields.find(field => field.id === 'amount')?.maximumAmount, '1.005')
  const values = { reference: 'Cash payment', date: '2026-01-02', amount: '1.005', accountId }
  assert.deepEqual(payableCommand(id, payment, values), {
    action: 'payment', reference: values.reference, date: values.date, amount: '1.005',
    billId: id, expectedRevision: 4, accountId,
  })
  assert.throws(() => payableCommand(id, payment, { ...values, date: '2025-12-31' }))
  assert.throws(() => payableCommand(id, payment, { ...values, amount: '1.0005' }))
  const credit = { ...payment, action: 'credit' } as const
  const reversal = { ...payment, action: 'reversal', adjustmentId: id } as const
  assert.deepEqual(payableFormModel(credit, {}, t).fields.map(field => field.id), ['reference', 'date', 'amount'])
  assert.deepEqual(payableFormModel(reversal, {}, t).fields.map(field => field.id), ['reference', 'date'])
  assert.equal(payableCommand(id, credit, values).action, 'credit')
  assert.equal(payableCommand(id, reversal, values).action, 'reversal')
  const reverseCredit = { ...reversal, action: 'reverseCredit' } as const
  const voidBill = { ...payment, action: 'voidBill' } as const
  assert.deepEqual(payableFormModel(reverseCredit, {}, t).fields.map(field => field.id), ['reference', 'date'])
  assert.deepEqual(payableFormModel(voidBill, {}, t).fields.map(field => field.id), ['reference', 'date'])
  assert.deepEqual(payableCommand(id, reverseCredit, values), { action: 'reverseCredit', billId: id,
    expectedRevision: 4, adjustmentId: id, reference: values.reference, date: values.date })
  assert.deepEqual(payableCommand(id, voidBill, values), { action: 'voidBill', billId: id,
    expectedRevision: 4, reference: values.reference, date: values.date })
})

test('a voided bill remains visible with its history and source but has no payment actions', () => {
  const voided = { ...bill, voidedOn: '2026-02-04', sourceReceiptId: accountId,
    due: { currency: 'KWD' as const, amount: '0.000' }, adjustments: [] }
  const page = { organizationId: id, teamId: id, write: true, page: 1, supplier: { id, name: 'Supplier', reference: '' },
    balances: [], bills: [voided], count: 1, selectedBill: null }
  assert.equal(payableWorkspaceModel(page, 'en-GB', t).workspace.table.rows[0]?.openLabel, 'Paper supply · cash.voided')
  const detail = payableWorkspaceModel({ ...page, selectedBill: voided }, 'en-GB', t)
  assert.deepEqual(detail.workspace.actions, [])
  assert.equal(detail.source?.path, '/finance/live/cash/receipts/' + accountId)
  assert.ok(detail.facts.facts.some(fact => fact.value.startsWith('cash.voided')))
})
