import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { FinanceDraftEvidenceQuerySchema, FinanceDraftEvidencePageSchema,
  FinanceDraftFileMetadataSchema } from '../finance-draft-evidence.js'

const input = () => ({ requestId: randomUUID(), source: { kind: 'message', id: randomUUID() },
  attachmentIds: [randomUUID()] })
test('evidence accepts bounded explicit source references, never global or authority filters', () => {
  const value = input()
  assert.equal(FinanceDraftEvidenceQuerySchema.parse(value).pageSize, 25)
  for (const patch of [{ attachmentIds: [] }, { attachmentIds: Array.from({ length: 101 }, () => randomUUID()) },
    { attachmentIds: [value.attachmentIds[0], value.attachmentIds[0]] }, { search: 'x'.repeat(121) },
    { page: -1 }, { pageSize: 11 }, { cursor: 'opaque' }, { organizationId: randomUUID() },
    { source: { kind: 'knowledge', id: randomUUID() } }, { source: { kind: 'message', id: 'raw' } }])
    assert.equal(FinanceDraftEvidenceQuerySchema.safeParse({ ...value, ...patch }).success, false)
})
test('metadata and directory outputs are strict, bounded and string sized', () => {
  const meta = { id: randomUUID(), filename: 'invoice.pdf', mime: 'application/pdf', sizeBytes: '9007199254740993' }
  assert.deepEqual(FinanceDraftFileMetadataSchema.parse(meta), meta)
  for (const patch of [{ sizeBytes: 14 }, { sizeBytes: '-1' }, { storageKey: 'private' }, { url: 'https://example.test' }])
    assert.equal(FinanceDraftFileMetadataSchema.safeParse({ ...meta, ...patch }).success, false)
  const request = FinanceDraftEvidenceQuerySchema.parse(input())
  const page = { requestId: request.requestId, source: request.source, search: '', page: 0, pageSize: 25,
    scope: { organizationId: randomUUID(), teamId: randomUUID(), actorId: randomUUID() }, files: [meta],
    total: 1, coverage: 'provided_source_files' }
  assert.equal(FinanceDraftEvidencePageSchema.safeParse(page).success, true)
  for (const patch of [{ nextCursor: 'private-row' }, { withheldCount: 2 }, { total: 101 }, { hasMore: true }])
    assert.equal(FinanceDraftEvidencePageSchema.safeParse({ ...page, ...patch }).success, false)
})
