import assert from 'node:assert/strict'
import test from 'node:test'
import { FinanceDraftContentSchema, FinanceDraftWriteSchema, FinanceDraftInventoryQuerySchema,
  FinanceDraftValidationSchema } from '../finance-drafts.js'

const id = '00000000-0000-4000-8000-000000000001'
const ref = { organizationId: id, teamId: id, provider: 'deepcrm', authorityBindingId: id,
  nativeObjectId: 'business-object', nativeRecordId: 'commercial-party' }
const entered = <T>(value: T) => ({ value, source: { kind: 'entered' } })
const intent = () => ({ schemaVersion: 1, billTo: { role: 'business', reference: ref, commercial: {} },
  serviceLocation: null, deliveryContact: null, payer: null, issuerIntent: {}, currency: entered('GBP'),
  issueDate: null, dueDate: null, terms: null, lines: [], evidence: [] })

test('incomplete commercial intent is a draft and cannot claim legal readiness', () => {
  assert.ok(FinanceDraftContentSchema.safeParse(intent()).success)
  assert.ok(FinanceDraftValidationSchema.safeParse({ issueReadiness: 'unavailable',
    reasons: ['jurisdiction_rules_unavailable'], obligation: false }).success)
  for (const patch of [{ issueReadiness: 'ready' }, { obligation: true }])
    assert.equal(FinanceDraftValidationSchema.safeParse({ issueReadiness: 'unavailable',
      reasons: ['jurisdiction_rules_unavailable'], obligation: false, ...patch }).success, false)
})

test('strict allowlists refuse whole CRM records and operator profiles; independent parties keep their scope', () => {
  for (const patch of [{ operator: { email: 'operator@example.test' } }, { crmRecord: { data: {} } },
    { billTo: { ...intent().billTo, profile: {} } }, { issuerIntent: { avatar: 'private' } },
    { payer: { ...intent().billTo, reference: { ...ref, teamId: '00000000-0000-4000-8000-000000000002' } } }])
    assert.equal(FinanceDraftContentSchema.safeParse({ ...intent(), ...patch }).success, false)
  assert.equal(FinanceDraftContentSchema.safeParse({ ...intent(), deliveryContact: {
    role: 'business', reference: ref } }).success, false)
  assert.equal(FinanceDraftContentSchema.safeParse({ ...intent(), serviceLocation: {
    reference: ref } }).success, false, 'unproven CRM location mapping stays unavailable')
})

test('money is decimal text with explicit provenance; duplicate identities and bad dates refuse', () => {
  const line = { lineId: 'line-1', description: entered('Work'), quantity: entered('1'), unitPrice: entered('100'),
    discountPercent: entered('0'), tax: entered({ mode: 'none' }) }
  assert.ok(FinanceDraftContentSchema.safeParse({ ...intent(), lines: [line] }).success)
  for (const changed of [{ ...line, quantity: entered(1) }, { ...line, unitPrice: entered('1e3') },
    { ...line, unitPrice: entered('-1') }, { ...line, quantity: { value: '1' } }])
    assert.equal(FinanceDraftContentSchema.safeParse({ ...intent(), lines: [changed] }).success, false)
  assert.equal(FinanceDraftContentSchema.safeParse({ ...intent(), lines: [line, line] }).success, false)
  assert.equal(FinanceDraftContentSchema.safeParse({ ...intent(), dueDate: entered('2026-02-30') }).success, false)
})

test('write contract pins key, ID and revision; explicit client filtering is all or nothing', () => {
  const write = { contractVersion: 1, key: id, draftId: id, expectedRevision: 0, content: intent() }
  assert.ok(FinanceDraftWriteSchema.safeParse(write).success)
  for (const patch of [{ key: undefined }, { expectedRevision: -1 }, { contractVersion: 2 }, { issue: true }])
    assert.equal(FinanceDraftWriteSchema.safeParse({ ...write, ...patch }).success, false)
  assert.deepEqual(FinanceDraftInventoryQuerySchema.parse({}), { limit: 25 })
  assert.equal(FinanceDraftInventoryQuerySchema.safeParse({ authorityBindingId: id }).success, false)
  assert.ok(FinanceDraftInventoryQuerySchema.safeParse({ authorityBindingId: id,
    nativeObjectId: 'object', nativeRecordId: 'record' }).success)
  assert.equal(FinanceDraftInventoryQuerySchema.safeParse({ teamId: id }).success, false)
})
