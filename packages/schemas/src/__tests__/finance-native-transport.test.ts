import assert from 'node:assert/strict'
import test from 'node:test'
import { FinanceNativeTransportContextSchema, FinanceNativeTransportRequirementSchema,
  FinanceNativeTransportInventoryQuerySchema, FinanceNativeTransportSnapshotSchema,
  FinanceNativeTransportCapacityQuerySchema, FinanceNativeRecoveredOperationSchema,
  FinanceNativeAllocationCreateSchema } from '../finance-native-transport.js'

const id = '00000000-0000-4000-8000-000000000001'

test('context separates independent policy admission from unavailable financial effects', () => {
  const context = { contractVersion: 1, organizationId: id, teamId: id, ledger: null,
    admittedActions: [{ resourceType: 'finance_invoice', action: 'create' }],
    effects: 'unavailable', customerAvailability: 'not_asserted' }
  assert.deepEqual(FinanceNativeTransportContextSchema.parse(context), context)
  for (const change of [{ effects: 'ready' }, { enabled: true }, { sourceReady: true },
    { customerAvailability: 'delivered' }, { authority: true }])
    assert.equal(FinanceNativeTransportContextSchema.safeParse({ ...context, ...change }).success, false)
  for (const pair of [{ resourceType: 'finance_issuer', action: 'create' },
    { resourceType: 'finance_credit', action: 'assign' }, { resourceType: 'finance_invoice', action: 'admin' }])
    assert.equal(FinanceNativeTransportRequirementSchema.safeParse(pair).success, false)
})

test('finite snapshot and explicit client filter refuse ambient context and lossy numeric watermarks', () => {
  const snapshot = { ledgerId: id, throughSequence: '9223372036854775807' }
  assert.equal(FinanceNativeTransportSnapshotSchema.parse(snapshot).throughSequence, snapshot.throughSequence)
  for (const throughSequence of [1, '01', '-1', '9223372036854775808'])
    assert.equal(FinanceNativeTransportSnapshotSchema.safeParse({ ...snapshot, throughSequence }).success, false)
  for (const change of [{ projectId: id }, { teamId: id }, { limit: '25' }, { filter: {} }, { limit: 101 }])
    assert.equal(FinanceNativeTransportInventoryQuerySchema.safeParse({ snapshot, ...change }).success, false)
  assert.deepEqual(FinanceNativeTransportInventoryQuerySchema.parse({ snapshot }),
    { snapshot, filter: null, limit: 25 })
  assert.equal(FinanceNativeTransportCapacityQuerySchema.safeParse({ snapshot,
    source: { kind: 'credit', creditId: id, settlementId: id } }).success, false)
})

test('commands keep exact attempt keys and decimal strings, never browser authority claims', () => {
  const command = { contractVersion: 1, key: id, ledgerId: id, allocationId: id,
    source: { kind: 'settlement', settlementId: id }, invoiceId: id,
    money: { currency: 'GBP', amount: '9007199254740993.01' }, effectiveDate: '2026-11-08',
    expectedThroughSequence: '1', disputedAmount: null }
  const parsed = FinanceNativeAllocationCreateSchema.parse(command)
  assert.equal(parsed.key, command.key); assert.equal(parsed.money.amount, command.money.amount)
  for (const change of [{ key: undefined }, { approved: true }, { actor: { humanSubject: id } },
    { money: { currency: 'GBP', amount: 0.01 } }])
    assert.equal(FinanceNativeAllocationCreateSchema.safeParse({ ...command, ...change }).success, false)
  assert.deepEqual(FinanceNativeRecoveredOperationSchema.parse({ receipt: null, customerAvailability: 'not_asserted' }),
    { receipt: null, customerAvailability: 'not_asserted' })
  assert.equal(FinanceNativeRecoveredOperationSchema.safeParse({ receipt: null,
    customerAvailability: 'not_asserted', retrySucceeded: true }).success, false)
})
