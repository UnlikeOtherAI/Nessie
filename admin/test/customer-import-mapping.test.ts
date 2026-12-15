import assert from 'node:assert/strict'
import test from 'node:test'
import { CommsCustomerImportBatchSchema, type CommsCustomerImportMapping } from '@nessie/schemas'

import { importHasStarted, recoveredImportStep } from '../src/facades/comms-customer-imports/lifecycle'
import { importContextLost, importErrorKey } from '../src/facades/comms-customer-imports/errors'
import { completeImportMappings, importMappingProblems } from '../src/facades/comms-customer-imports/mapping'
import { newImportPropertyKey } from '../src/facades/comms-customer-imports/property-key'
import { ApiClientError, type ApiClient } from '@nessie/client-core'
import { customerImportApi } from '../src/facades/comms-customer-imports/api'

const batch = CommsCustomerImportBatchSchema.parse({
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', teamId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  provider: 'deepcrm', state: 'mapping', source: { kind: 'upload', filename: 'customers.csv', hash: 'hash',
    pageId: null, versionId: null, savedAt: null, native: false }, expiresAt: '2026-09-30T20:00:00Z',
  sheets: [{ name: 'Clients', rows: 4, columns: 5 }], selection: { sheet: 'Clients', headerRow: 1 },
  columns: [{ index: 0, header: 'Name' }, { index: 2, header: 'Name' }, { index: 4, header: '' }],
  sample: [{ ordinal: 2, values: ['Robin', 'ignored', 'robin@example.com', null, 'Czech'] }],
  properties: [{ key: 'name', label: 'Name', type: 'personal_name', providerType: 'personal_name', writable: true,
    required: true, hasDefault: false, multi: false, identity: null, isName: true, options: [] },
  { key: 'stage', label: 'Stage', type: 'enum', providerType: 'select', writable: true, required: true,
    hasDefault: true, multi: false, identity: null, isName: false, options: [] },
  { key: 'derived', label: 'Derived', type: 'text', providerType: 'text', writable: false, required: false,
    hasDefault: false, multi: false, identity: null, isName: false, options: [] }],
  schemaHash: 'schema', mappings: [{ column: 0, destination: { kind: 'existing', key: 'name' } }],
  mappingHash: 'a'.repeat(64), suggestion: { state: 'suggested', code: null, message: null }, validation: null,
  counts: { total: 3, imported: 0, skipped: 0, invalid: 0, failed: 0, uncertain: 0, pending: 3 },
  rows: [], nextRowCursor: null, notice: null,
})

test('duplicate and missing headings preserve original column indexes, including ignored columns', () => {
  const mappings = completeImportMappings(batch)
  assert.deepEqual(mappings.map((row) => row.column), [0, 2, 4])
  assert.equal(mappings[1]?.destination.kind, 'ignore')
  assert.deepEqual(importMappingProblems(batch, mappings), [], 'required property with a default demanded a mapping')
})

test('the columns step names the missing name, a field chosen twice, an unnamed detail and an unfillable field', () => {
  const mappings = completeImportMappings(batch)
  const missing: CommsCustomerImportMapping[] = mappings.map((row) => ({ ...row, destination: { kind: 'ignore' } }))
  assert.deepEqual(importMappingProblems(batch, missing), [{ kind: 'name' }])
  const needy = { ...batch, properties: batch.properties.map((property) =>
    property.key === 'stage' ? { ...property, hasDefault: false } : property) }
  assert.deepEqual(importMappingProblems(needy, missing), [{ kind: 'name' }, { kind: 'needed', field: 'Stage' }])
  const stage = (column: number): CommsCustomerImportMapping => ({ column, destination: { kind: 'existing', key: 'stage' } })
  assert.deepEqual(importMappingProblems(batch, [...mappings, stage(1), stage(3), stage(5)]),
    [{ kind: 'twice', field: 'Stage' }], 'a field chosen three times was named more than once')
  // Everything still to do is said at once: the name and the field chosen twice together.
  assert.deepEqual(importMappingProblems(batch, [...missing, stage(1), stage(3)]),
    [{ kind: 'name' }, { kind: 'twice', field: 'Stage' }])
  const unnamed: CommsCustomerImportMapping = { column: 4, destination: { kind: 'new', key: '', label: '  ' } }
  assert.deepEqual(importMappingProblems(batch, [mappings[0]!, unnamed]), [{ kind: 'unnamed' }])
  const language = (column: number): CommsCustomerImportMapping =>
    ({ column, destination: { kind: 'new', key: newImportPropertyKey('Language', column), label: 'Language' } })
  assert.deepEqual(importMappingProblems(batch, [mappings[0]!, language(2)]), [])
  assert.deepEqual(importMappingProblems(batch, [mappings[0]!, language(2), language(4)]),
    [{ kind: 'twice', field: 'Language' }], 'two new details of one name were let through as two fields')
  assert.deepEqual(importMappingProblems(batch, [mappings[0]!, { column: 4, destination: { kind: 'existing', key: 'derived' } }]),
    [{ kind: 'invalid' }])
})

test('explicit labels produce schema-valid keys across languages without inferring column meaning', () => {
  for (const [label, column] of [['Příští schůzka', 1], ['客户偏好', 2], ['1', 3], ['!!!', 4], ['A', 5]] as const) {
    const key = newImportPropertyKey(label, column)
    assert.match(key, /^[a-z][a-z0-9_]{1,62}$/)
    assert.equal(key, newImportPropertyKey(label, column))
  }
  assert.notEqual(newImportPropertyKey('客户偏好', 2), newImportPropertyKey('客户姓名', 2))
})

test('final uncertain accounting opens receipts while partially written blocked batches stay immutable', () => {
  const finished = { ...batch, state: 'blocked' as const, counts: { ...batch.counts, pending: 0, uncertain: 3 } }
  assert.equal(recoveredImportStep(finished), 'results')
  assert.equal(importHasStarted(finished), true)
  const partial = { ...batch, state: 'blocked' as const, counts: { ...batch.counts, imported: 1, pending: 2 } }
  assert.equal(recoveredImportStep(partial), 'progress')
  assert.equal(importHasStarted(partial), true)
  assert.equal(recoveredImportStep({ ...batch, state: 'approval_required' }), 'review')
  assert.equal(importHasStarted(batch), false)
})

test('authority/disclosure/model failures translate a bounded code and never provider message content', () => {
  assert.equal(importErrorKey(new ApiClientError('private sample or secret', 'IMPORT_DISCLOSURE_WIDENING', 403)),
    'import.errors.disclosure')
  assert.equal(importErrorKey(new ApiClientError('token', 'IMPORT_AUTHORITY_CHANGED', 409)), 'import.errors.authorityChanged')
  assert.equal(importErrorKey(new Error('private payload')), 'import.errors.failed')
})

test('source discovery omits empty search and preserves trimmed search with the server cursor', async () => {
  const paths: string[] = []
  const api = customerImportApi({ get: async (path: string) => {
    paths.push(path)
    return { sources: [], nextCursor: null }
  } } as unknown as ApiClient)
  await api.sources()
  await api.sources('   ')
  await api.sources('  clients  ', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
  for (const path of paths.slice(0, 2)) {
    assert.equal(new URL(path, 'https://fixture.example').searchParams.has('query'), false)
  }
  const query = new URL(paths[2]!, 'https://fixture.example').searchParams
  assert.equal(query.get('query'), 'clients')
  assert.equal(query.get('cursor'), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
})

test('structural source/owner/authority loss clears context while ordinary CRM refusals retain corrections', () => {
  for (const code of ['IMPORT_NOT_FOUND', 'IMPORT_SOURCE_UNAVAILABLE', 'IMPORT_SOURCE_DENIED',
    'IMPORT_DISCLOSURE_WIDENING', 'IMPORT_SOURCE_CHANGED', 'IMPORT_AUTHORITY_CHANGED']) {
    assert.equal(importContextLost(new ApiClientError('private input', code, 403)), true)
  }
  for (const code of ['CRM_UNAUTHORIZED', 'CRM_INPUT_REQUIRED', 'CRM_APPROVAL_REQUIRED', 'INVALID_MAPPING']) {
    assert.equal(importContextLost(new ApiClientError('bounded refusal', code, 403)), false)
  }
})

test('a name split over two columns is one mapping; every other property still takes one column', () => {
  const split: CommsCustomerImportMapping[] = [
    { column: 0, destination: { kind: 'existing', key: 'name' } }, { column: 2, destination: { kind: 'existing', key: 'name' } },
    { column: 4, destination: { kind: 'ignore' } },
  ]
  assert.deepEqual(importMappingProblems(batch, split), [], 'given and family name in two columns were refused')
  const stage = (column: number): CommsCustomerImportMapping => ({ column, destination: { kind: 'existing', key: 'stage' } })
  assert.deepEqual(importMappingProblems(batch, [split[0]!, stage(2), stage(4)]), [{ kind: 'twice', field: 'Stage' }])
})

test('reading another service, pasted text and a spent sign-in each have words of their own', () => {
  const key = (code: string) => importErrorKey(new ApiClientError('provider text is never shown', code, 400))
  assert.equal(key('IMPORT_REMOTE_UNAUTHORIZED'), 'import.errors.signInEnded')
  assert.equal(key('IMPORT_REMOTE_BUSY'), 'import.errors.remoteBusy')
  assert.equal(key('IMPORT_REMOTE_TOO_LARGE'), 'import.errors.remoteTooLarge')
  assert.equal(key('IMPORT_TEXT_NO_PEOPLE'), 'import.errors.textNoPeople')
  assert.equal(key('IMPORT_TEXT_TOO_LONG'), 'import.errors.textTooLong')
  assert.equal(key('ARCHIVE_TABLE'), 'import.errors.archiveTable')
  assert.equal(key('CONTACT_LIST_NOT_FOUND'), 'import.errors.listGone')
  // A source still being read sends a reopened dialog back to its start, never to a step that would write.
  assert.equal(recoveredImportStep({ ...batch, state: 'reading', reading: { rows: 12 } }), 'source')
})

test('the review reads people after a cursor and saves the choice as source rows and a list', async () => {
  const requests: Array<{ body?: unknown; method: string; path: string }> = []
  const people = { people: [], nextCursor: null, total: 0, addable: 0, blank: 0 }
  const api = customerImportApi({
    get: async (path: string) => { requests.push({ method: 'GET', path }); return people },
    post: async (path: string, body: unknown) => { requests.push({ body, method: 'POST', path }); return batch },
    put: async (path: string, body: unknown) => { requests.push({ body, method: 'PUT', path }); return batch },
  } as unknown as ApiClient)
  await api.people(batch.id, 1001)
  await api.choose(batch.id, { includedOrdinals: [2, 5], listId: null })
  await api.prepare(batch.id)
  await api.continueReading(batch.id)
  const root = `/api/v1/comms/customer-imports/${batch.id}`
  assert.deepEqual(requests, [
    { method: 'GET', path: `${root}/people?afterOrdinal=1001` },
    { body: { includedOrdinals: [2, 5], listId: null }, method: 'PUT', path: `${root}/choice` },
    { body: {}, method: 'POST', path: `${root}/prepare` },
    { body: {}, method: 'POST', path: `${root}/read` },
  ])
  // A choice that names something other than rows and a list never leaves the browser.
  await assert.rejects(api.choose(batch.id, { includedOrdinals: [0], listId: null }))
})
