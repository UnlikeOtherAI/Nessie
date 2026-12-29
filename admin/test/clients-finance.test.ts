import assert from 'node:assert/strict'
import test from 'node:test'
import { financeClientPath, financeRouteReference, referenceFromCrm, financeLeaseValid,
  sameFinanceBinding, sameFinanceReference, currentFinanceClient, currentFinanceClientPage,
} from '../src/facades/finance-clients/model'
import type { FinanceClientCapabilities, FinanceClientPage, FinanceClientResolution } from '@nessie/schemas'
import { crmRecordPath } from '../src/facades/comms-crm/paths'

const ref = { organizationId: '11111111-1111-4111-8111-111111111111',
  teamId: '22222222-2222-4222-8222-222222222222', provider: 'deepcrm' as const,
  authorityBindingId: '33333333-3333-4333-8333-333333333333', nativeObjectId: 'people / native',
  nativeRecordId: 'same-name?one#exact' }
const binding = { organizationId: ref.organizationId, teamId: ref.teamId, provider: ref.provider,
  authorityBindingId: ref.authorityBindingId, authorityId: '44444444-4444-4444-8444-444444444444',
  namespaceId: '55555555-5555-4555-8555-555555555555' }
const params = { provider: ref.provider, teamId: ref.teamId, bindingId: ref.authorityBindingId,
  objectId: ref.nativeObjectId, recordId: ref.nativeRecordId }

test('cold links use authenticated organisation and exact copied binding with encoded native IDs', () => {
  assert.equal(financeClientPath(ref), '/finance/live/clients/deepcrm/' + ref.teamId + '/'
    + ref.authorityBindingId + '/people%20%2F%20native/same-name%3Fone%23exact')
  assert.deepEqual(financeRouteReference(params, ref.organizationId, ref.teamId), ref)
  assert.equal(crmRecordPath({ kind: 'objects', provider: ref.provider, teamId: ref.teamId,
    objectId: ref.nativeObjectId }, ref.nativeRecordId), '/comms/records/deepcrm/' + ref.teamId
      + '/people%20%2F%20native/same-name%3Fone%23exact')
})

test('foreign teams, absent auth, unknown provider and malformed bindings refuse without substitution', () => {
  for (const input of [{ ...params, teamId: binding.authorityId }, { ...params, provider: 'hubspot' },
    { ...params, bindingId: 'latest' }, { ...params, recordId: '' }, { ...params, objectId: undefined }])
    assert.equal(financeRouteReference(input, ref.organizationId, ref.teamId), null)
  assert.equal(financeRouteReference(params, undefined, ref.teamId), null)
  assert.equal(financeRouteReference(params, ref.organizationId, undefined), null)
  const copied = { ...params, bindingId: binding.namespaceId }
  assert.equal(financeRouteReference(copied, ref.organizationId, ref.teamId)?.authorityBindingId, binding.namespaceId)
})

test('CRM sections admit only exact ready native roles under the validated current authority', () => {
  const crm = { provider: ref.provider, teamId: ref.teamId, authorityId: binding.authorityId,
    objectId: ref.nativeObjectId, recordId: ref.nativeRecordId }
  const role = { state: 'ready' as const, role: 'person' as const, nativeObjectId: ref.nativeObjectId,
    objectType: 'person', label: 'People', schemaVersion: '1' }
  assert.deepEqual(referenceFromCrm(binding, [role], crm), ref)
  for (const changed of [{ ...crm, authorityId: binding.namespaceId }, { ...crm, teamId: binding.namespaceId },
    { ...crm, objectId: 'location' }, { ...crm, provider: 'hubspot' }])
    assert.equal(referenceFromCrm(binding, [role], changed), null)
  assert.equal(referenceFromCrm(binding, [{ state: 'denied', role: 'person', code: 'DENIED' }], crm), null)
})

test('freshness expires exactly at 30 seconds and rejects pre-resume responses and clock rollback', () => {
  assert.equal(financeLeaseValid(100, 30_099, 100), true)
  assert.equal(financeLeaseValid(100, 30_100, 100), false)
  assert.equal(financeLeaseValid(100, 200, 101), false)
  assert.equal(financeLeaseValid(100, 99, 100), false)
})

test('reference identity excludes observations and namespace comparison is property-order independent', () => {
  assert.equal(sameFinanceReference(ref, { ...ref }), true)
  assert.equal(sameFinanceReference(ref, { ...ref, nativeRecordId: 'homonym-two' }), false)
  assert.equal(sameFinanceBinding(binding, { namespaceId: binding.namespaceId, authorityId: binding.authorityId,
    authorityBindingId: binding.authorityBindingId, provider: binding.provider,
    teamId: binding.teamId, organizationId: binding.organizationId }), true)
  assert.equal(sameFinanceBinding(binding, { ...binding, authorityBindingId: binding.namespaceId }), false)
})

test('current identity cannot relabel a saved filter with another homonym, retired binding or changed source revision', () => {
  const provenance = { source: 'deepcrm' as const, authorityVersion: 'authority-1', catalogSchemaVersion: 'catalog-1',
    observedAt: '2026-11-08T00:00:00Z', visibility: 'current_viewer' as const, financialRecords: 'unavailable' as const }
  const source: Extract<FinanceClientCapabilities, { state: 'ready' }> = { state: 'ready', binding, provenance, roles: [{
    state: 'ready', role: 'person', nativeObjectId: ref.nativeObjectId,
    objectType: 'person', label: 'People', schemaVersion: '3' }] }
  const resolved: FinanceClientResolution = { binding, provenance, client: { reference: ref, role: 'person',
    displayName: 'Same name', schemaVersion: '3', recordVersion: '9', contactFields: [], redactedKeys: [] } }
  assert.equal(currentFinanceClient(ref, source, resolved), true)
  const retired = { ...ref, authorityBindingId: binding.namespaceId }
  assert.equal(currentFinanceClient(retired, source, { ...resolved,
    client: { ...resolved.client, reference: retired } }), false)
  assert.equal(currentFinanceClient(ref, source, { ...resolved, client: { ...resolved.client,
    reference: { ...ref, nativeRecordId: 'other-homonym' } } }), false)
  assert.equal(currentFinanceClient(ref, source, { ...resolved,
    binding: { ...binding, namespaceId: binding.authorityId } }), false)
  assert.equal(currentFinanceClient(ref, source, { ...resolved,
    provenance: { ...provenance, authorityVersion: 'authority-2' } }), false)
  assert.equal(currentFinanceClient(ref, source, { ...resolved, client: { ...resolved.client, role: 'business' } }), false)
  assert.equal(currentFinanceClient(ref, source, { ...resolved, client: { ...resolved.client, schemaVersion: '4' } }), false)
})

test('a Finance search rejects changed directories and mixed rows before presenting a page or its cursor', () => {
  const provenance = { source: 'deepcrm' as const, authorityVersion: '1', catalogSchemaVersion: '2',
    observedAt: '2026-11-08T00:00:00Z', visibility: 'current_viewer' as const, financialRecords: 'unavailable' as const }
  const source: Extract<FinanceClientCapabilities, { state: 'ready' }> = { state: 'ready', binding, provenance, roles: [{
    state: 'ready', role: 'person', nativeObjectId: ref.nativeObjectId,
    objectType: 'person', label: 'People', schemaVersion: '3' }] }
  const row = { reference: ref, role: 'person' as const, displayName: 'Name', schemaVersion: '3',
    recordVersion: '5', contactFields: [], redactedKeys: [] }
  const page: FinanceClientPage = { binding, provenance, records: [row], nextCursor: 'next', coverage: 'page' }
  assert.equal(currentFinanceClientPage('person', source, page), true)
  assert.equal(currentFinanceClientPage('business', source, page), false)
  assert.equal(currentFinanceClientPage('person', source, { ...page, records: [],
    provenance: { ...provenance, catalogSchemaVersion: '3' } }), false)
  for (const changed of [{ ...row, schemaVersion: '4' }, { ...row, role: 'business' as const },
    { ...row, reference: { ...ref, teamId: binding.namespaceId } }])
    assert.equal(currentFinanceClientPage('person', source, { ...page, records: [row, changed] }), false)
})
