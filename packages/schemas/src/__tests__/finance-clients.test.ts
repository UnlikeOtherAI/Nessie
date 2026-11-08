import assert from 'node:assert/strict'
import test from 'node:test'
import { FinanceClientRefSchema, FinanceClientSearchQuerySchema, FinanceClientCapabilitiesSchema,
  FinanceClientRecordSchema, FinanceClientNamespaceTransitionSchema, FinanceClientCreateAdmissionQuerySchema,
  FinanceClientCreateAdmissionSchema } from '../finance-clients.js'

const id = '00000000-0000-4000-8000-000000000001'
const reference = { organizationId: id, teamId: id, provider: 'deepcrm',
  authorityBindingId: id, nativeObjectId: 'native-company', nativeRecordId: 'native-record' }

test('Finance client identity is strict, DeepCRM-only and independent of observed revisions', () => {
  assert.deepEqual(FinanceClientRefSchema.parse(reference), reference)
  for (const extra of [{ authorityVersion: '2' }, { schemaVersion: '3' }, { recordVersion: '4' },
    { name: 'Harbour Studio' }, { email: 'same@example.test' }, { balance: 0 }])
    assert.equal(FinanceClientRefSchema.safeParse({ ...reference, ...extra }).success, false)
  for (const change of [{ provider: 'hubspot' }, { authorityBindingId: '' }, { nativeObjectId: '' },
    { nativeRecordId: '' }, { teamId: 'external-uoa-team' }])
    assert.equal(FinanceClientRefSchema.safeParse({ ...reference, ...change }).success, false)
})

test('search permits only explicit business/person roles and bounded native pagination', () => {
  assert.equal(FinanceClientSearchQuerySchema.parse({ role: 'person', authorityBindingId: id }).limit, 25)
  for (const extra of [{ role: 'location' }, { role: 'financial_observation' }, { objectId: 'guess' },
    { teamId: id }, { organizationId: id }, { limit: 101 }, { limit: 0 }, { cursor: 'x'.repeat(8193) }])
    assert.equal(FinanceClientSearchQuerySchema.safeParse({ role: 'person', authorityBindingId: id,
      ...extra }).success, false)
})

test('capabilities and client projections cannot smuggle financial amounts or arbitrary CRM profiles', () => {
  assert.equal(FinanceClientCapabilitiesSchema.safeParse({ state: 'unavailable',
    code: 'FINANCE_CLIENT_UNAVAILABLE' }).success, true)
  const record = { reference, role: 'business', displayName: 'Harbour Studio', contactFields: [],
    redactedKeys: [], schemaVersion: 'schema-v1', recordVersion: '4' }
  assert.equal(FinanceClientRecordSchema.safeParse(record).success, true)
  assert.equal(FinanceClientRecordSchema.safeParse({ ...record, values: { turnover: 2_000_000 } }).success, false)
  assert.equal(FinanceClientRecordSchema.safeParse({ ...record, contactFields: [
    { key: 'turnover', label: 'Turnover', type: 'currency', value: '2000000' }] }).success, false)
})

test('namespace transitions require an exact prior generation and an explicit operator decision', () => {
  const input = { expectedNamespaceId: id, endpoint: 'https://api.deepcrm.live/mcp', confirmed: true }
  assert.deepEqual(FinanceClientNamespaceTransitionSchema.parse(input), input)
  assert.equal(FinanceClientNamespaceTransitionSchema.safeParse({ ...input, confirmed: false }).success, false)
  assert.equal(FinanceClientNamespaceTransitionSchema.safeParse({ ...input, expectedNamespaceId: undefined })
    .success, false)
})

const admissionQuery = { role: 'business', authorityBindingId: id, nativeObjectId: id }
const admissionObservation = { binding: { organizationId: id, teamId: id, provider: 'deepcrm', authorityBindingId: id,
  authorityId: id, namespaceId: id }, principalId: id, role: 'business', nativeObjectId: id,
  objectType: 'company', schemaVersion: 'fingerprint', nativeSchemaVersion: 7, create: 'allowed',
  observedAt: '2026-11-08T12:00:00.000Z', provenance: { source: 'deepcrm', authorityVersion: 'authority-1',
  catalogSchemaVersion: '7', observedAt: '2026-11-08T12:00:01.000Z', visibility: 'current_viewer',
  financialRecords: 'unavailable' } }

test('admission query requires exact role/binding/object and refuses caller-supplied authority claims', () => {
  assert.deepEqual(FinanceClientCreateAdmissionQuerySchema.parse(admissionQuery), admissionQuery)
  for (const patch of [{ role: 'location' }, { authorityBindingId: undefined }, { nativeObjectId: '' },
    { nativeObjectId: undefined }, { teamId: id }, { organizationId: id }, { principalId: id },
    { projectId: id }, { canConfigure: true }, { values: { name: 'must-not-leak' } }])
    assert.equal(FinanceClientCreateAdmissionQuerySchema.safeParse({ ...admissionQuery, ...patch }).success, false)
})

test('admission result is strict and distinguishes native allowed, approval and denial observations', () => {
  for (const create of ['allowed', 'approval_required', 'denied'])
    assert.equal(FinanceClientCreateAdmissionSchema.parse({ ...admissionObservation, create }).create, create)
  for (const patch of [{ create: 'ready' }, { nativeObjectId: 'company' }, { principalId: '' },
    { nativeSchemaVersion: -1 }, { nativeSchemaVersion: '7' }, { observedAt: undefined },
    { observedAt: '2026-11-08' }, { name: 'must-not-leak' }, { values: {} }, { grant: true }])
    assert.equal(FinanceClientCreateAdmissionSchema.safeParse({ ...admissionObservation, ...patch }).success, false)
  assert.equal(FinanceClientCreateAdmissionSchema.safeParse({ ...admissionObservation,
    provenance: { ...admissionObservation.provenance, financialRecords: 'ready' } }).success, false)
})
