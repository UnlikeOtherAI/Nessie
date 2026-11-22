import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { readReferenceList, StoredReferenceListSchema } from '../reference-list.js'

test('transcript markers accept the supported version without accepting record data or totals', () => {
  for (const kind of ['email', 'documents', 'crm']) {
    const marker = { schemaVersion: 1, kind }
    assert.deepEqual(readReferenceList({ postedByRun: randomUUID(), referenceList: marker }), marker)
    for (const patch of [{ schemaVersion: 2 }, { kind: 'url' }, { total: 12 }, { rows: [] }, { title: 'Private' }])
      assert.equal(readReferenceList({ referenceList: { ...marker, ...patch } }), null)
  }
  for (const value of [null, undefined, [], {}, 'bad']) assert.equal(readReferenceList(value), null)
})

test('private locators cannot store titles, bodies, queries, or unbounded identifier sets', () => {
  const ids = [randomUUID(), randomUUID()]
  const document = { kind: 'documents', publishedOnly: true, pageIds: ids }
  const email = { kind: 'email', mailboxId: randomUUID(), agentId: randomUUID(), messageIds: ids }
  const record = { kind: 'contacts', provider: 'deepcrm', teamId: randomUUID(), authorityId: randomUUID(),
    objectId: 'person', recordId: 'r-1', authorityVersion: 'v1' }
  for (const input of [document, email, { kind: 'crm', records: [record] }])
    assert.deepEqual(StoredReferenceListSchema.parse(input), input)
  for (const input of [{ ...document, query: 'private query' }, { ...email, body: 'text' },
    { ...email, messageIds: Array(21).fill(ids[0]) }, { kind: 'crm', records: [{ ...record, title: 'Secret' }] }])
    assert.equal(StoredReferenceListSchema.safeParse(input).success, false)
})
