import assert from 'node:assert/strict'
import test from 'node:test'
import { FinanceNativeAssociationRemapSchema } from '@nessie/schemas'
import { FinanceNativeAssociationReviewQuerySchema, FinanceNativeAssociationReviewSchema,
  financeNativeAssociationReviewHash, financeNativeAssociationTargetObservation,
  type FinanceNativeAssociationReviewQuery, type FinanceNativeAssociationDocumentAnchor } from '../src/services/finance-native-association/contracts.js'

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const reference = { organizationId: id(1), teamId: id(2), provider: 'deepcrm' as const,
  authorityBindingId: id(3), nativeObjectId: 'company-object', nativeRecordId: 'debtor-a' }
const target = { ...reference, nativeRecordId: 'display-b' }
const query: FinanceNativeAssociationReviewQuery = { contractVersion: 1, ledgerId: id(4), documentId: id(5),
  expectedRevision: 1, target, reason: 'Oprava vazby po kontrole' }
const document: FinanceNativeAssociationDocumentAnchor = { id: id(5), kind: 'invoice', issuerId: id(6),
  issuerVersion: 1, economicDebtor: reference, evidenceHash: 'a'.repeat(64) }
const previous = { id: id(7), documentId: id(5), revision: 1, client: reference,
  reason: 'Original issue association', operationId: id(8) }
const resolution = { client: { reference: target, role: 'business', displayName: 'Current CRM name',
  contactFields: [], redactedKeys: [], schemaVersion: '2', recordVersion: '4' },
  binding: { organizationId: id(1), teamId: id(2), provider: 'deepcrm', authorityBindingId: id(3),
    authorityId: id(9), namespaceId: id(10) }, provenance: { source: 'deepcrm', authorityVersion: '2026-11-08T12:00:00.000Z',
    catalogSchemaVersion: '2', observedAt: '2026-11-08T13:00:00.000Z', visibility: 'current_viewer',
    financialRecords: 'unavailable' } }
const observed = financeNativeAssociationTargetObservation(resolution)
const hash = financeNativeAssociationReviewHash(query, document, previous, observed)

test('review pins the selected revision, immutable obligation, exact target versions and reviewed reason', () => {
  const review = FinanceNativeAssociationReviewSchema.parse({ query, document, previous, target: observed,
    reviewHash: hash, meaning: 'reviewed_linkage_only' })
  assert.equal(review.document.economicDebtor.nativeRecordId, 'debtor-a')
  assert.equal(review.target.reference.nativeRecordId, 'display-b')
  assert.equal(hash, financeNativeAssociationReviewHash({ ...query, target: { ...target } },
    { evidenceHash: document.evidenceHash, economicDebtor: reference, issuerVersion: 1,
      issuerId: id(6), kind: 'invoice', id: id(5) }, previous, observed))
  for (const changed of [{ ...query, expectedRevision: 2 }, { ...query, reason: 'Jiny duvod' },
    { ...query, target: { ...target, nativeRecordId: 'display-c' } }])
    assert.notEqual(hash, financeNativeAssociationReviewHash(changed, document, previous, observed))
  for (const changed of [{ ...document, economicDebtor: target }, { ...document, issuerVersion: 2 },
    { ...document, evidenceHash: 'b'.repeat(64) }])
    assert.notEqual(hash, financeNativeAssociationReviewHash(query, changed, previous, observed))
  for (const changed of [{ ...observed, recordVersion: '5' }, { ...observed, schemaVersion: '3' },
    { ...observed, authorityVersion: 'changed' }, { ...observed, namespaceId: id(11) },
    { ...observed, authorityId: id(12) }, { ...observed, catalogSchemaVersion: '3' },
    { ...observed, role: 'person' as const }])
    assert.notEqual(hash, financeNativeAssociationReviewHash(query, document, previous, changed))
  assert.notEqual(hash, financeNativeAssociationReviewHash(query, document,
    { ...previous, id: id(13), revision: 2 }, observed))
})

test('source observation discards current names, contacts and observation time without inventing a revision', () => {
  const renamed = financeNativeAssociationTargetObservation({ ...resolution,
    client: { ...resolution.client, displayName: 'Renamed CRM record', contactFields: [{ key: 'email', label: 'Email',
      type: 'email', value: 'private@example.test' }] },
    provenance: { ...resolution.provenance, observedAt: '2026-11-08T14:00:00.000Z' } })
  assert.deepEqual(renamed, observed)
  assert.deepEqual(Object.keys(observed).sort(), ['reference', 'role', 'authorityId', 'namespaceId',
    'authorityVersion', 'catalogSchemaVersion', 'schemaVersion', 'recordVersion'].sort())
  assert.equal(financeNativeAssociationTargetObservation({ ...resolution,
    client: { ...resolution.client, recordVersion: null } }).recordVersion, null)
})

test('strict remap accepts linkage intent only and refuses attempted obligation or capacity transfers', () => {
  const command = { ...query, key: id(14), reviewHash: hash }
  assert.equal(FinanceNativeAssociationRemapSchema.parse(command).reason, query.reason)
  for (const extra of [{ economicDebtor: target }, { issuerId: id(15) }, { currency: 'GBP' },
    { grossAmount: '0.00' }, { settlementId: id(16) }, { transferCapacity: true },
    { content: { billTo: target } }, { authority: true }, { reviewed: true }])
    assert.equal(FinanceNativeAssociationRemapSchema.safeParse({ ...command, ...extra }).success, false)
  assert.equal(FinanceNativeAssociationReviewQuerySchema.safeParse({ ...query, key: id(14) }).success, false)
  assert.equal(FinanceNativeAssociationRemapSchema.safeParse({ ...command, expectedRevision: 0 }).success, false)
  assert.equal(FinanceNativeAssociationRemapSchema.safeParse({ ...command, reason: '  ' }).success, false)
})

test('review readback rejects mixed documents, targets, revisions and unverified commitments', () => {
  const value = { query, document, previous, target: observed, reviewHash: hash, meaning: 'reviewed_linkage_only' }
  for (const changed of [{ ...value, reviewHash: '0'.repeat(64) },
    { ...value, previous: { ...previous, revision: 2 } },
    { ...value, document: { ...document, id: id(99) } },
    { ...value, target: { ...observed, reference: { ...target, nativeRecordId: 'another' } } }])
    assert.equal(FinanceNativeAssociationReviewSchema.safeParse(changed).success, false)
})
