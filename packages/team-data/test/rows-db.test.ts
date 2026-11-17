import assert from 'node:assert/strict'

import type { TableRefusalCode, TableWriteRowsRequest } from '@nessie/schemas'

import { createTable, getTable, isTeamDataRefusal, readTableHistory, writeRows } from '../src/index.js'
import { dbTest, eqCompiler, fakeViewer, tablesFixture, type TablesFixture } from './tables-fixture.js'

// Each write mode and each refusal, `ifVersion`, `expectedCount`,
// idempotent replay and row undo.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "Row writes"

const contacts = (f: TablesFixture) => createTable(f.deps, f.viewer, {
  name: 'Contacts', columns: [
    { name: 'Email', kind: 'text', options: { format: 'email' }, unique: true },
    { name: 'Name', kind: 'text' },
    { name: 'Visits', kind: 'integer' },
    { name: 'Spend', kind: 'decimal' },
    { name: 'Active', kind: 'boolean' },
    { name: 'Since', kind: 'date' },
    { name: 'Seen', kind: 'instant' },
    { name: 'Stage', kind: 'enum', options: { choices: [{ code: 'new', label: 'New' }, { code: 'won', label: 'Won' }] } },
  ],
})

const code = (expected: TableRefusalCode) => (error: unknown) => isTeamDataRefusal(error, expected)

dbTest('insert normalises every kind and answers one outcome per row', async (t) => {
  const f = await tablesFixture(t)
  await contacts(f)
  const result = await writeRows(f.deps, f.viewer, { table: 'contacts', mode: 'insert', rows: [
    { id: 'ada', values: { email: 'ada@example.com', name: 'Ada', visits: '3', spend: 12.5, active: true,
      since: '2026-02-28', seen: '2026-11-17T10:30:00+01:00', stage: 'new' } },
    { values: { email: 'not an email' } },
    { values: { visits: 1.5 } },
    { values: { since: '2026-02-30' } },
    { values: { stage: 'lost' } },
    { values: { colour: 'red' } },
    { values: { name: '' } },
  ] })
  assert.deepEqual(result.outcomes.map((outcome) => outcome.status),
    ['accepted', 'refused', 'refused', 'refused', 'refused', 'refused', 'accepted'])
  assert.deepEqual(result.outcomes.slice(1, 6).map((outcome) => outcome.error?.code),
    ['invalid_value', 'invalid_value', 'invalid_value', 'unknown_choice', 'unknown_column'])
  assert.equal(result.outcomes[1]!.error?.path, '/rows/1/values/email')
  assert.deepEqual(result.outcomes[4]!.error?.alternatives, ['new', 'won'])
  assert.equal(result.accepted, 2)
  assert.equal(result.refused, 5)
  assert.equal(result.rowCount, 2)
  assert.ok(result.seq)
  const history = await readTableHistory(f.deps, f.viewer, 'contacts')
  const entry = history.entries[0]!
  assert.equal(entry.kind, 'rows.insert')
  assert.deepEqual(entry.detail.rowIds?.[0], 'ada')
  const seen = entry.detail.cells?.find((cell) => cell.rowId === 'ada' && cell.after === '2026-11-17T09:30:00Z')
  assert.ok(seen, 'an instant is stored in UTC')
  assert.ok(entry.detail.cells?.some((cell) => cell.after === '12.5'), 'a decimal is returned as a string')
})

dbTest('update with ifVersion refuses a row that moved on and answers it as it is now', async (t) => {
  const f = await tablesFixture(t)
  await contacts(f)
  await writeRows(f.deps, f.viewer, { table: 'contacts', mode: 'insert', rows: [{ id: 'a', values: { name: 'A' } }] })
  const first = await writeRows(f.deps, f.viewer, { table: 'contacts', mode: 'update',
    rows: [{ id: 'a', values: { name: 'Anna' }, ifVersion: 1 }] })
  assert.equal(first.outcomes[0]!.version, 2)
  const stale = await writeRows(f.deps, f.viewer, { table: 'contacts', mode: 'update',
    rows: [{ id: 'a', values: { name: 'Ann' }, ifVersion: 1 }, { id: 'missing', values: { name: 'X' } }] })
  assert.equal(stale.outcomes[0]!.error?.code, 'version_conflict')
  assert.equal(stale.outcomes[0]!.current?.values.name, 'Anna')
  assert.equal(stale.outcomes[0]!.current?.version, 2)
  assert.equal(stale.outcomes[1]!.error?.code, 'unknown_row')
  assert.equal(stale.seq, null)
  const history = await readTableHistory(f.deps, f.viewer, 'contacts')
  const update = history.entries.find((entry) => entry.kind === 'rows.update')!
  assert.deepEqual(update.detail.cells?.map((cell) => [cell.before, cell.after]), [['A', 'Anna']])
})

dbTest('upsert matches on a unique column, and refuses a column that is not unique', async (t) => {
  const f = await tablesFixture(t)
  await contacts(f)
  await writeRows(f.deps, f.viewer, { table: 'contacts', mode: 'insert',
    rows: [{ id: 'a', values: { email: 'a@example.com', name: 'A' } }] })
  const result = await writeRows(f.deps, f.viewer, { table: 'contacts', mode: 'upsert', on: 'email', rows: [
    { values: { email: 'a@example.com', name: 'Anna' } }, { values: { email: 'b@example.com', name: 'B' } },
    { values: { name: 'no email' } }] })
  assert.equal(result.outcomes[0]!.id, 'a')
  assert.equal(result.outcomes[1]!.status, 'accepted')
  assert.equal(result.outcomes[2]!.error?.code, 'required_value')
  assert.equal(result.rowCount, 2)
  await assert.rejects(writeRows(f.deps, f.viewer, { table: 'contacts', mode: 'upsert', on: 'name',
    rows: [{ values: { name: 'A' } }] }), code('upsert_needs_unique'))
})

dbTest('delete stamps rows, restore brings them back, and a restore that repeats a unique value is refused', async (t) => {
  const f = await tablesFixture(t)
  await contacts(f)
  await writeRows(f.deps, f.viewer, { table: 'contacts', mode: 'insert', rows: [
    { id: 'a', values: { email: 'a@example.com' } }, { id: 'b', values: { email: 'b@example.com' } }] })
  const deleted = await writeRows(f.deps, f.viewer, { table: 'contacts', mode: 'delete', ids: ['a', 'b', 'zzz'] })
  assert.deepEqual(deleted.outcomes.map((outcome) => outcome.status), ['accepted', 'accepted', 'refused'])
  assert.equal(deleted.rowCount, 0)
  await writeRows(f.deps, f.viewer, { table: 'contacts', mode: 'insert', rows: [{ values: { email: 'a@example.com' } }] })
  const restored = await writeRows(f.deps, f.viewer, { table: 'contacts', mode: 'restore', ids: ['a', 'b'] })
  assert.equal(restored.outcomes[0]!.error?.code, 'duplicate_value')
  assert.equal(restored.outcomes[1]!.status, 'accepted')
  assert.equal(restored.rowCount, 2)
  const history = await readTableHistory(f.deps, f.viewer, 'contacts')
  const deletion = history.entries.find((entry) => entry.kind === 'rows.delete')!
  assert.equal(deletion.restorable, true, 'row a is still in the bin')
  assert.equal((await getTable(f.deps, f.viewer, 'contacts')).table.rowCount, 2)
})

dbTest('updateWhere and deleteWhere hold the caller to its count, and keep the filter', async (t) => {
  const f = await tablesFixture(t)
  await contacts(f)
  await writeRows(f.deps, f.viewer, { table: 'contacts', mode: 'insert', rows: [
    { id: 'a', values: { stage: 'new' } }, { id: 'b', values: { stage: 'new' } }, { id: 'c', values: { stage: 'won' } }] })
  const where = { kind: 'predicate', field: 'stage', op: 'eq', value: 'new' } as const
  await assert.rejects(writeRows(f.deps, f.viewer, { table: 'contacts', mode: 'updateWhere', where,
    set: { stage: 'won' }, expectedCount: 3 }, { compilePredicate: eqCompiler }),
  (error: unknown) => isTeamDataRefusal(error, 'count_mismatch') && error.refusal.count === 2)
  const updated = await writeRows(f.deps, f.viewer, { table: 'contacts', mode: 'updateWhere', where,
    set: { stage: 'won' }, expectedCount: 2 }, { compilePredicate: eqCompiler })
  assert.equal(updated.accepted, 2)
  assert.deepEqual(updated.outcomes, [])
  const history = await readTableHistory(f.deps, f.viewer, 'contacts')
  assert.deepEqual(history.entries[0]!.detail.where, where)
  assert.equal(history.entries[0]!.detail.cells?.length, 2)
  const won = { kind: 'predicate', field: 'stage', op: 'eq', value: 'won' } as const
  const removed = await writeRows(f.deps, f.viewer, { table: 'contacts', mode: 'deleteWhere', where: won,
    expectedCount: 3 }, { compilePredicate: eqCompiler })
  assert.equal(removed.rowCount, 0)
  await assert.rejects(writeRows(f.deps, f.viewer, { table: 'contacts', mode: 'deleteWhere', where: won,
    expectedCount: 0 }), /needs the query compiler/)
})

dbTest('a repeated idempotency key answers the first result and writes nothing', async (t) => {
  const f = await tablesFixture(t)
  await contacts(f)
  const request: TableWriteRowsRequest = { table: 'contacts', mode: 'insert', idempotencyKey: 'import-1',
    rows: [{ values: { name: 'Once' } }] }
  const first = await writeRows(f.deps, f.viewer, request)
  const second = await writeRows(f.deps, f.viewer, request)
  assert.deepEqual(second, first)
  assert.equal((await getTable(f.deps, f.viewer, 'contacts')).table.rowCount, 1)
  const other = fakeViewer(f.base)
  assert.equal((await writeRows(f.deps, other, request)).rowCount, 2, 'another actor\'s key is its own')
  f.setNow(new Date('2026-11-18T10:00:00Z'))
  assert.equal((await writeRows(f.deps, f.viewer, request)).rowCount, 3, 'a key is answered for a day')
})

dbTest('text over 32 KiB is refused; a table key that is not there is not available', async (t) => {
  const f = await tablesFixture(t)
  await contacts(f)
  const result = await writeRows(f.deps, f.viewer, { table: 'contacts', mode: 'insert',
    rows: [{ values: { name: 'x'.repeat(32 * 1024 + 1) } }] })
  assert.equal(result.outcomes[0]!.error?.code, 'limit_cell_text')
  await assert.rejects(writeRows(f.deps, f.viewer, { table: 'nope', mode: 'delete', ids: ['a'] }), code('not_available'))
})
