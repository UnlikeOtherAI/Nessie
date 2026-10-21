import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CommsCustomerImportBatchSchema, type CommsCustomerImportBatch, type CommsImportSources,
} from '@nessie/schemas'

import {
  canAdd, columnsUsed, importOutcome, matchesSearch, newListNameTaken, offeredSources, offeredWays, tickedOrdinals,
  type FoundPerson,
} from '../src/components/features/comms/add-contacts/add-contacts-model'
import { addContactsPhase } from '../src/facades/comms-customer-imports/lifecycle'

const sources = (overrides: Partial<CommsImportSources> = {}): CommsImportSources => ({
  hubspot: { account: null, state: 'not_connected' }, linkedin: { available: false },
  mailchimp: { available: false }, text: { available: false }, ...overrides,
})

test('a way or a source is offered only where it can work', () => {
  // Before the server has said what it offers, and where it offers nothing: a form, and a file.
  for (const known of [null, sources()]) {
    assert.deepEqual(offeredWays(known), ['hand', 'import'])
    assert.deepEqual(offeredSources(known, false), ['file', 'linkedin'])
  }
  assert.deepEqual(offeredWays(sources({ text: { available: true } })), ['hand', 'import', 'paste'])
  assert.deepEqual(offeredSources(sources({ mailchimp: { available: true } }), false), ['file', 'linkedin', 'mailchimp'])
  // HubSpot is drawn where it has something to say; unconnected, only to who can reach the page that connects it.
  for (const state of ['ready', 'is_crm', 'forbidden'] as const) {
    assert.ok(offeredSources(sources({ hubspot: { account: null, state } }), false).includes('hubspot'))
  }
  assert.ok(!offeredSources(sources(), false).includes('hubspot'))
  assert.ok(offeredSources(sources(), true).includes('hubspot'))
})

const person = (ordinal: number, name: string, details: string[], issue = false): FoundPerson => ({
  details, name, ordinal, issue: issue ? { code: 'INVALID_EMAIL', propertyKey: 'email', reason: 'bounded' } : null,
})
const PEOPLE = [
  person(2, 'Jana Nováková', ['jana@acme.cz', 'Acme s.r.o.']), person(3, '山田 太郎', ['taro@example.co.jp']),
  person(4, 'Marek', ['not-an-email'], true), person(5, '', ['+420 605 123 456']),
]

test('who is added is everyone who can be, less those unticked', () => {
  assert.deepEqual(tickedOrdinals(PEOPLE, new Set()), [2, 3, 5])
  assert.deepEqual(tickedOrdinals(PEOPLE, new Set([3])), [2, 5])
  // A row that cannot be added is never in, ticked or not.
  assert.deepEqual(tickedOrdinals(PEOPLE, new Set([2, 3, 5])), [])
})

test('a search finds what a row shows, in any script and letter case', () => {
  const found = (query: string) => PEOPLE.filter((row) => matchesSearch(row, query)).map((row) => row.ordinal)
  assert.deepEqual(found(''), [2, 3, 4, 5])
  assert.deepEqual(found('  NOVÁK '), [2])
  assert.deepEqual(found('太郎'), [3])
  assert.deepEqual(found('acme'), [2])
  assert.deepEqual(found('605 123'), [5])
  assert.deepEqual(found('nobody'), [])
})

test('the Add button needs somebody ticked and, for a new list, a name the team does not use', () => {
  assert.equal(canAdd(0, { kind: 'none' }), false)
  assert.equal(canAdd(1, { kind: 'none' }), true)
  assert.equal(canAdd(3, { id: 'l1', kind: 'existing' }), true)
  assert.equal(canAdd(3, { kind: 'new', name: '   ' }), false)
  assert.equal(canAdd(3, { kind: 'new', name: 'Workshop guests' }), true)
  const lists = [{ name: 'Jarní zpravodaj' }, { name: 'Prague leads' }]
  assert.equal(newListNameTaken(lists, '  jarní ZPRAVODAJ '), true)
  assert.equal(newListNameTaken(lists, 'Jarni zpravodaj'), false)
  assert.equal(newListNameTaken(lists, ''), false)
})

type Batch = CommsCustomerImportBatch
const batch = (overrides: Partial<Batch>): Batch => CommsCustomerImportBatchSchema.parse({
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', teamId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', provider: 'deepcrm',
  state: 'mapping', expiresAt: '2026-10-14T20:00:00Z',
  source: { kind: 'upload', filename: 'Connections.csv', hash: 'hash', pageId: null, versionId: null, savedAt: null, native: false },
  sheets: [{ name: 'Connections', rows: 4, columns: 5 }], selection: { sheet: 'Connections', headerRow: 4 },
  columns: [{ index: 0, header: 'First Name' }, { index: 1, header: 'Last Name' }, { index: 2, header: 'Email Address' },
    { index: 3, header: '' }, { index: 4, header: 'Connected On' }],
  sample: [], schemaHash: 'schema',
  properties: [{ key: 'name', label: 'Name', type: 'personal_name', providerType: 'personal_name', writable: true,
    required: true, hasDefault: false, multi: false, identity: null, isName: true, options: [] },
  { key: 'email', label: 'Email', type: 'email', providerType: 'email', writable: true, required: false,
    hasDefault: false, multi: false, identity: 'email', isName: false, options: [] }],
  mappings: [
    { column: 1, destination: { kind: 'existing', key: 'name' } }, { column: 0, destination: { kind: 'existing', key: 'name' } },
    { column: 2, destination: { kind: 'existing', key: 'email' } },
    { column: 3, destination: { kind: 'new', key: 'preferred_language', label: 'Preferred language' } },
    { column: 4, destination: { kind: 'ignore' } },
  ],
  mappingHash: 'a'.repeat(64), suggestion: { state: 'suggested', code: null, message: null }, validation: null,
  counts: { total: 3, imported: 0, skipped: 0, invalid: 0, failed: 0, uncertain: 0, pending: 3 },
  rows: [], nextRowCursor: null, notice: null, ...overrides,
})

test('the columns line says which field comes from which column, joined names as one, and what is left behind', () => {
  assert.deepEqual(columnsUsed(batch({})), {
    unused: [{ header: 'Connected On', index: 4 }],
    used: [
      { field: 'Name', columns: [{ header: 'First Name', index: 0 }, { header: 'Last Name', index: 1 }] },
      { field: 'Email', columns: [{ header: 'Email Address', index: 2 }] },
      { field: 'Preferred language', columns: [{ header: '', index: 3 }] },
    ],
  })
})

test('an import is where its batch says: reading, columns to finish, people to check, adding, done', () => {
  const counts = batch({}).counts
  assert.equal(addContactsPhase(null), 'choose')
  assert.equal(addContactsPhase(batch({ state: 'reading', reading: { rows: 500 } })), 'reading')
  assert.equal(addContactsPhase(batch({ state: 'source' })), 'reading')
  assert.equal(addContactsPhase(batch({ mappingHash: null })), 'columns')
  assert.equal(addContactsPhase(batch({})), 'review')
  // A property the CRM would not make leaves the people checkable; nothing was written.
  assert.equal(addContactsPhase(batch({ state: 'approval_required' })), 'review')
  assert.equal(addContactsPhase(batch({ state: 'ready' })), 'adding')
  assert.equal(addContactsPhase(batch({ state: 'importing' })), 'adding')
  assert.equal(addContactsPhase(batch({ state: 'blocked', counts: { ...counts, imported: 1, pending: 2 } })), 'adding')
  assert.equal(addContactsPhase(batch({ state: 'blocked', counts: { ...counts, uncertain: 3, pending: 0 } })), 'done')
  for (const state of ['completed', 'cancelled', 'expired'] as const) assert.equal(addContactsPhase(batch({ state })), 'done')
})

test('an outcome is three numbers: added, already there, and everything else that is not in', () => {
  const counts = { total: 26, imported: 23, skipped: 2, invalid: 0, failed: 1, uncertain: 0, pending: 0 }
  // Of the two skipped, one was already a contact and one repeated an earlier row.
  assert.deepEqual(importOutcome(batch({ counts, existingRows: 1 })), { added: 23, existing: 1, notAdded: 2 })
  assert.deepEqual(importOutcome(batch({ counts: { ...counts, imported: 5, skipped: 0, failed: 0, pending: 21 }, state: 'cancelled' })),
    { added: 5, existing: 0, notAdded: 21 })
})
