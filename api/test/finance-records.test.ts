import assert from 'node:assert/strict'
import test from 'node:test'

import { getFinanceRecordsReadCapability } from '../src/services/finance-records/service.js'

// These exercise the exported unavailable boundary, not a simulated production reader.
test('receivables discovery returns no empty ledger, amounts, history or schedule evidence', () => {
  const result = getFinanceRecordsReadCapability()
  assert.equal(result.status, 'unavailable')
  assert.equal(result.authorization, 'not_evaluated')
  assert.equal(result.surface, 'internal_machine_interface')
  assert.equal(result.contractVersion, 1)
  assert.equal(result.records, null)
  assert.equal(result.exactOutstanding, null)
  assert.equal(result.scheduleInput, null)
  assert.deepEqual(result.provenance, {
    kind: 'not_observed', bindingGeneration: null, sourceVersion: null,
    providerAsOf: null, observedAt: null, knownAt: null,
  })
  assert.deepEqual(result.coverage, {
    principal: 'not_observed', correction: 'not_observed', payment: 'not_observed',
    credit: 'not_observed', dispute: 'not_observed', association: 'not_observed', economicIdentity: 'not_observed',
  })
})

test('draft storage and Xero connectivity cannot stand in for authoritative receivables', () => {
  const { sources } = getFinanceRecordsReadCapability()
  assert.deepEqual(sources.native, { status: 'unsupported', reason: 'native_issued_records_missing' })
  assert.equal(sources.xero.status, 'unavailable')
  assert.equal(sources.xero.reason, 'finance_read_prerequisites_missing')
  assert.equal(sources.xero.booksOwnership, 'not_evaluated')
  assert.deepEqual(sources.xero.missingPrerequisites, [
    'current_finance_read_admission_missing',
    'provider_contact_client_mapping_missing',
    'canonical_economic_identity_missing',
    'versioned_component_reader_missing',
  ])
})

test('untyped callers cannot enable discovery with claimed grants, books, mappings or provider pages', () => {
  const baseline = getFinanceRecordsReadCapability()
  const forbidden = () => { throw new Error('Untrusted input was consulted') }
  const claims = {
    verified: true, organizationId: 'foreign-org', teamId: 'sibling-team', role: 'owner',
    permission: 'external_sales_read', binding: { verified: true, tenantId: 'shared-books', generation: 'old' },
    client: { name: 'Same name', email: 'same@example.test', nativeRecordId: 'guessed' },
    pages: [{ Invoices: [{ Type: 'ACCREC', Status: 'AUTHORISED', Total: '120.00', AmountDue: '70.00' }] }],
    payments: { complete: false }, credits: { complete: false }, disputes: { complete: false },
    canonicalDocumentId: 'claimed-native-mirror',
    accessToken: 'private-test-marker', profile: { name: 'private-test-profile' },
    transport: forbidden,
  }
  for (const input of [claims, new Proxy({}, { get: forbidden }), { get verified() { return forbidden() } }]) {
    const result = Reflect.apply(getFinanceRecordsReadCapability, undefined, [input])
    assert.deepEqual(result, baseline)
    assert.doesNotMatch(JSON.stringify(result), /private-test-marker|private-test-profile|same@example/)
  }
})

test('one caller cannot change later discovery results through a returned object', () => {
  const first = getFinanceRecordsReadCapability()
  Reflect.set(first, 'status', 'available')
  Reflect.set(first.coverage, 'principal', 'complete')
  Reflect.set(first.provenance, 'knownAt', '2026-11-08T00:00:00.000Z')
  Reflect.set(first.sources.xero.missingPrerequisites, 'length', 0)
  const next = getFinanceRecordsReadCapability()
  assert.equal(next.status, 'unavailable')
  assert.equal(next.coverage.principal, 'not_observed')
  assert.equal(next.provenance.knownAt, null)
  assert.equal(next.sources.xero.missingPrerequisites.length, 4)
})
