import assert from 'node:assert/strict'

import type { TablePredicate } from '@nessie/schemas'

import {
  createTable, isTeamDataRefusal, loadReadableCatalogs, loadTableCatalog, readTableHistory, runQuery, writeRows,
} from '../src/index.js'
import { dbTest, fakeViewer, tablesFixture, type TablesFixture } from './tables-fixture.js'

// `updateWhere` and `deleteWhere` through the real validator and compiler:
// a lookup into another table, case-insensitive text, relative time, and a
// count that is checked against exactly what the same filter matches in a
// query. docs/plans/2026-11-17-team-databases/data-and-queries.md → "Row writes"

const RING = 'team-data-test-ring-not-a-secret-0123456789'

const seed = async (f: TablesFixture) => {
  await createTable(f.deps, f.viewer, { name: 'Contacts', columns: [
    { name: 'Email', kind: 'text', options: { format: 'email' } },
    { name: 'Name', kind: 'text' },
    { name: 'Seen', kind: 'instant' },
    { name: 'Stage', kind: 'enum',
      options: { choices: [{ code: 'new', label: 'New' }, { code: 'won', label: 'Won' }] } },
  ] })
  await createTable(f.deps, f.viewer, { name: 'Blocked', columns: [{ name: 'Email', kind: 'text' }] })
  await writeRows(f.deps, f.viewer, { table: 'contacts', mode: 'insert', rows: [
    { id: 'a', values: { email: 'Ada@Example.com', name: 'Ada', seen: '2026-11-15T08:00:00Z', stage: 'new' } },
    { id: 'b', values: { email: 'bob@example.com', name: 'Bob', seen: '2026-10-01T08:00:00Z', stage: 'new' } },
    { id: 'c', values: { email: 'cy@example.com', name: 'Cy', seen: '2026-11-16T08:00:00Z', stage: 'new' } },
    { id: 'd', values: { email: null, name: 'Dee', seen: '2026-11-16T09:00:00Z', stage: 'new' } },
  ] })
  await writeRows(f.deps, f.viewer, { table: 'blocked', mode: 'insert',
    rows: [{ values: { email: 'ada@example.com' } }] })
}

/** What a query by the same viewer counts with the same filter. */
const counted = async (f: TablesFixture, where: TablePredicate): Promise<number> =>
  f.connections.withTeamDatabase(f.team.id, 'read', async (session) => {
    const catalog = await loadTableCatalog(session, 'contacts')
    const otherTables = await loadReadableCatalogs(session, f.viewer, { exceptTableId: catalog.table.id })
    const result = await runQuery(session, { version: '0', mode: 'aggregate', from: 'contacts', where,
      dimensions: [], metrics: [{ id: 'n', op: 'count' }], take: 1 }, catalog,
    { now: f.deps.now!(), timeZone: 'UTC', otherTables, encryptionKeyRing: RING })
    assert.equal(result.mode, 'aggregate')
    return Number(result.groups[0]?.n)
  })

const liveIds = async (f: TablesFixture): Promise<string[]> =>
  f.connections.withTeamDatabase(f.team.id, 'read', async (session) => {
    const catalog = await loadTableCatalog(session, 'contacts')
    const result = await runQuery(session, { version: '0', mode: 'records', from: 'contacts', select: ['id'],
      take: 100 }, catalog, { now: f.deps.now!(), timeZone: 'UTC', otherTables: [], encryptionKeyRing: RING })
    return result.mode === 'records' ? result.rows.map((row) => row.id) : []
  })

dbTest('deleteWhere with notInTable and inLast holds the caller to what the query counts', async (t) => {
  const f = await tablesFixture(t)
  await seed(f)
  // Not blocked whatever the capitals, and seen in the last 7 days before 2026-11-17 09:00 UTC.
  const where: TablePredicate = { kind: 'and', items: [
    { kind: 'predicate', field: 'email', op: 'notInTable', table: 'blocked', column: 'email', caseInsensitive: true },
    { kind: 'predicate', field: 'seen', op: 'inLast', amount: 7, unit: 'day' },
  ] }
  const expected = await counted(f, where)
  assert.equal(expected, 2, 'c, and d whose empty email is in no table')
  await assert.rejects(writeRows(f.deps, f.viewer, { table: 'contacts', mode: 'deleteWhere', where,
    expectedCount: 3 }), (error: unknown) => isTeamDataRefusal(error, 'count_mismatch') && error.refusal.count === 2)
  const removed = await writeRows(f.deps, f.viewer, { table: 'contacts', mode: 'deleteWhere', where,
    expectedCount: expected })
  assert.equal(removed.accepted, 2)
  assert.equal(removed.rowCount, 2)
  assert.deepEqual((await liveIds(f)).sort(), ['a', 'b'])
})

dbTest('updateWhere with inTable or a case-insensitive name changes exactly the rows it counted', async (t) => {
  const f = await tablesFixture(t)
  await seed(f)
  const where: TablePredicate = { kind: 'or', items: [
    { kind: 'predicate', field: 'email', op: 'inTable', table: 'blocked', column: 'email', caseInsensitive: true },
    { kind: 'predicate', field: 'name', op: 'eq', value: 'BOB', caseInsensitive: true },
  ] }
  assert.equal(await counted(f, where), 2)
  const exact: TablePredicate = { kind: 'predicate', field: 'email', op: 'inTable', table: 'blocked', column: 'email' }
  assert.equal(await counted(f, exact), 0, 'without caseInsensitive the capitals must match')
  const updated = await writeRows(f.deps, f.viewer, { table: 'contacts', mode: 'updateWhere', where,
    set: { stage: 'won' }, expectedCount: 2 })
  assert.equal(updated.accepted, 2)
  const history = await readTableHistory(f.deps, f.viewer, 'contacts')
  assert.deepEqual(history.entries[0]!.detail.rowIds?.sort(), ['a', 'b'])
  assert.deepEqual(history.entries[0]!.detail.where, where)
  assert.equal(await counted(f, { kind: 'predicate', field: 'stage', op: 'eq', value: 'won' }), 2)
})

dbTest('a filter is validated first: unknown fields and unreadable tables are refused at their pointer', async (t) => {
  const f = await tablesFixture(t)
  await seed(f)
  await assert.rejects(writeRows(f.deps, f.viewer, { table: 'contacts', mode: 'deleteWhere',
    where: { kind: 'predicate', field: 'colour', op: 'isNull' }, expectedCount: 0 }),
  (error: unknown) => isTeamDataRefusal(error, 'unknown_field') && error.refusal.path === '/where/field')
  await assert.rejects(writeRows(f.deps, f.viewer, { table: 'contacts', mode: 'updateWhere', set: { stage: 'won' },
    where: { kind: 'predicate', field: 'name', op: 'inLast', amount: 1, unit: 'day' }, expectedCount: 0 }),
  (error: unknown) => isTeamDataRefusal(error, 'operator_not_allowed'))
  // A project's table the viewer may not read is no table to look into.
  const member = fakeViewer(f.base, { reads: [f.anchor.id] })
  await createTable(f.deps, member, { name: 'Secret', projectId: f.anchor.id,
    columns: [{ name: 'Email', kind: 'text' }] })
  const lookup: TablePredicate = { kind: 'predicate', field: 'email', op: 'inTable', table: 'secret', column: 'email' }
  await assert.rejects(writeRows(f.deps, f.viewer, { table: 'contacts', mode: 'deleteWhere', where: lookup,
    expectedCount: 0 }), (error: unknown) => isTeamDataRefusal(error, 'unknown_table'))
  const allowed = await writeRows(f.deps, member, { table: 'contacts', mode: 'deleteWhere', where: lookup,
    expectedCount: 0 })
  assert.equal(allowed.accepted, 0, 'the project member may look into it; nothing matched')
})

dbTest('a write by filter carries the search: it acts on exactly the rows a query with both reads', async (t) => {
  const f = await tablesFixture(t)
  await seed(f)
  const where: TablePredicate = { kind: 'predicate', field: 'stage', op: 'eq', value: 'new' }
  // Any text column contains "example.com" whatever the capitals: a, b and c, not Dee with no email.
  await assert.rejects(writeRows(f.deps, f.viewer, { table: 'contacts', mode: 'deleteWhere', where,
    search: 'EXAMPLE.com', expectedCount: 4 }),
  (error: unknown) => isTeamDataRefusal(error, 'count_mismatch') && error.refusal.count === 3)
  const updated = await writeRows(f.deps, f.viewer, { table: 'contacts', mode: 'updateWhere', where,
    search: 'bob', set: { stage: 'won' }, expectedCount: 1 })
  assert.equal(updated.accepted, 1)
  const removed = await writeRows(f.deps, f.viewer, { table: 'contacts', mode: 'deleteWhere', where,
    search: 'EXAMPLE.com', expectedCount: 2 })
  assert.equal(removed.accepted, 2)
  assert.deepEqual((await liveIds(f)).sort(), ['b', 'd'])
  const history = await readTableHistory(f.deps, f.viewer, 'contacts')
  assert.equal(history.entries[0]!.detail.search, 'EXAMPLE.com')
  assert.deepEqual(history.entries[0]!.detail.rowIds?.sort(), ['a', 'c'])
})
