import assert from 'node:assert/strict'

import {
  addColumn, createTable, deleteTable, getTable, isTeamDataRefusal, listTables, loadTableCatalog,
  previewColumnTypeChange, quoteIdent, quoteTdTable, removeColumn, reorderColumns, restoreColumn, restoreTable,
  selectCell, cellFromDb, updateColumn, updateTable, writeRows,
} from '../src/index.js'
import { dbTest, tablesFixture, type TablesFixture } from './tables-fixture.js'

// Every row of the "Column changes" table, table undo and the quotas.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "Column changes"

const refusedWith = (code: string, check?: (refusal: Record<string, unknown>) => void) => (error: unknown) => {
  assert.ok(isTeamDataRefusal(error), `expected a refusal, got ${String(error)}`)
  assert.equal(error.code, code)
  check?.(error.refusal)
  return true
}

const venues = async (f: TablesFixture) => createTable(f.deps, f.viewer, {
  name: 'Venues', columns: [
    { name: 'Name', kind: 'text' },
    { name: 'Seats', kind: 'text' },
    { name: 'Kind', kind: 'enum', options: { choices: [{ code: 'bar', label: 'Bar' }, { code: 'cafe', label: 'Café' }] } },
  ],
})

const insert = (f: TablesFixture, rows: Array<Record<string, string | number | boolean | null>>) =>
  writeRows(f.deps, f.viewer, { table: 'venues', mode: 'insert', rows: rows.map((values) => ({ values })) })

/** The live values of one column, in creation order, as the wire carries them. */
const valuesOf = (f: TablesFixture, key: string) => f.connections.withTeamDatabase(f.team.id, 'read', async (session) => {
  const catalog = await loadTableCatalog(session, 'venues')
  const column = catalog.columns.find((candidate) => candidate.key === key)!
  const result = await session.client.query<Record<string, unknown>>(
    `SELECT ${selectCell(column)} FROM ${quoteTdTable(catalog.table.physical)} WHERE _deleted_at IS NULL ORDER BY _seq`)
  return result.rows.map((row) => cellFromDb(column.kind, row[column.physical]))
})

dbTest('creating the first table creates the database, makes keys from names and lists it', async (t) => {
  const f = await tablesFixture(t)
  assert.equal((await listTables(f.deps, f.viewer)).database, 'none')
  const created = await venues(f)
  assert.equal(created.table.key, 'venues')
  assert.deepEqual(created.columns.map((column) => column.key), ['name', 'seats', 'kind'])
  assert.deepEqual(created.columns[0]!.options, { format: 'plain' })
  assert.ok(created.seq)
  const again = await createTable(f.deps, f.viewer, { name: 'Venues' })
  assert.equal(again.table.key, 'venues_2')
  await assert.rejects(createTable(f.deps, f.viewer, { name: 'X', key: 'venues' }), refusedWith('key_taken'))
  const id = await createTable(f.deps, f.viewer, { name: 'IDs', columns: [{ name: 'id', kind: 'text' }] })
  assert.equal(id.columns[0]!.key, 'id_2')
  const list = await listTables(f.deps, f.viewer)
  assert.equal(list.database, 'ready')
  assert.deepEqual(list.tables.map((table) => table.key).sort(), ['ids', 'venues', 'venues_2'])
})

dbTest('adding a column leaves rows empty; a required one needs a default when rows exist', async (t) => {
  const f = await tablesFixture(t)
  await venues(f)
  await insert(f, [{ name: 'Lucerna' }, { name: 'Café Slavia' }])
  const city = await addColumn(f.deps, f.viewer, 'venues', { name: 'City', kind: 'text' })
  assert.deepEqual(await valuesOf(f, city.column.key), [null, null])
  await assert.rejects(addColumn(f.deps, f.viewer, 'venues', { name: 'Country', kind: 'text', required: true }),
    refusedWith('required_needs_default'))
  await addColumn(f.deps, f.viewer, 'venues', { name: 'Country', kind: 'text', required: true, default: 'CZ' })
  assert.deepEqual(await valuesOf(f, 'country'), ['CZ', 'CZ'])
  await assert.rejects(addColumn(f.deps, f.viewer, 'venues', { name: 'Code', kind: 'text', unique: true, default: 'x' }),
    refusedWith('repeated_values'))
})

dbTest('rename, describe, reorder and options are bookkeeping only; a choice is added freely', async (t) => {
  const f = await tablesFixture(t)
  const { columns } = await venues(f)
  const physicalBefore = await f.connections.withTeamDatabase(f.team.id, 'read', async (session) =>
    (await loadTableCatalog(session, 'venues')).columns.map((column) => column.physical))
  const name = columns[0]!
  await updateColumn(f.deps, f.viewer, 'venues', name.id, { name: 'Venue', key: 'venue', description: 'Its name' })
  await updateColumn(f.deps, f.viewer, 'venues', columns[2]!.id, { options: { choices: [
    { code: 'bar', label: 'Bar' }, { code: 'cafe', label: 'Coffee house' }, { code: 'club', label: 'Club' }] } })
  const order = [columns[2]!.id, columns[0]!.id, columns[1]!.id]
  assert.deepEqual((await reorderColumns(f.deps, f.viewer, 'venues', order)).columns.map((column) => column.id), order)
  await assert.rejects(reorderColumns(f.deps, f.viewer, 'venues', order.slice(1)), refusedWith('invalid_document'))
  const after = await f.connections.withTeamDatabase(f.team.id, 'read', async (session) =>
    loadTableCatalog(session, 'venues'))
  assert.deepEqual([...after.columns.map((column) => column.physical)].sort(), [...physicalBefore].sort())
  assert.equal(after.columns.find((column) => column.id === name.id)!.key, 'venue')
  await updateTable(f.deps, f.viewer, 'venues', { name: 'Places', key: 'places' })
  assert.equal((await getTable(f.deps, f.viewer, 'places')).table.name, 'Places')
})

dbTest('a choice in use cannot be removed; the refusal counts the rows', async (t) => {
  const f = await tablesFixture(t)
  const { columns } = await venues(f)
  await insert(f, [{ name: 'A', kind: 'cafe' }, { name: 'B', kind: 'cafe' }, { name: 'C', kind: 'bar' }])
  await assert.rejects(updateColumn(f.deps, f.viewer, 'venues', columns[2]!.id,
    { options: { choices: [{ code: 'bar', label: 'Bar' }] } }),
  refusedWith('choice_in_use', (refusal) => {
    assert.equal(refusal.count, 2)
    assert.equal((refusal.rowIds as string[]).length, 2)
  }))
})

dbTest('a type change converts in place, or previews what it would empty and needs emptyUnconvertible', async (t) => {
  const f = await tablesFixture(t)
  const { columns } = await venues(f)
  const seats = columns[1]!
  await insert(f, [{ name: 'A', seats: '120' }, { name: 'B', seats: ' 80 ' }, { name: 'C', seats: 'many' },
    { name: 'D', seats: null }])
  const preview = await previewColumnTypeChange(f.deps, f.viewer, 'venues', seats.id, { kind: 'integer' })
  assert.equal(preview.rowsChecked, 3)
  assert.equal(preview.unconvertible, 1)
  assert.deepEqual(preview.examples, ['many'])
  assert.equal(preview.rowIds.length, 1)
  await assert.rejects(updateColumn(f.deps, f.viewer, 'venues', seats.id, { kind: 'integer' }),
    refusedWith('unconvertible_values', (refusal) => {
      assert.equal(refusal.count, 1)
      assert.deepEqual(refusal.rowIds, preview.rowIds)
    }))
  assert.deepEqual(await valuesOf(f, 'seats'), ['120', ' 80 ', 'many', null])
  const changed = await updateColumn(f.deps, f.viewer, 'venues', seats.id, { kind: 'integer', emptyUnconvertible: true })
  assert.equal(changed.column.kind, 'integer')
  assert.deepEqual(await valuesOf(f, 'seats'), [120, 80, null, null])
  await updateColumn(f.deps, f.viewer, 'venues', seats.id, { kind: 'text' })
  assert.deepEqual(await valuesOf(f, 'seats'), ['120', '80', null, null])
  const name = columns[0]!
  const asChoice = await updateColumn(f.deps, f.viewer, 'venues', name.id, { kind: 'enum' })
  assert.deepEqual(asChoice.column.options, { choices: [
    { code: 'a', label: 'A' }, { code: 'b', label: 'B' }, { code: 'c', label: 'C' }, { code: 'd', label: 'D' }] })
  assert.deepEqual(await valuesOf(f, 'name'), ['a', 'b', 'c', 'd'])
})

dbTest('turning on required is refused while cells are empty, with the count and the row ids', async (t) => {
  const f = await tablesFixture(t)
  const { columns } = await venues(f)
  const written = await insert(f, [{ name: 'A', seats: '1' }, { name: 'B' }, { name: 'C' }])
  await assert.rejects(updateColumn(f.deps, f.viewer, 'venues', columns[1]!.id, { required: true }),
    refusedWith('empty_required_cells', (refusal) => {
      assert.equal(refusal.count, 2)
      assert.deepEqual(refusal.rowIds, written.outcomes.slice(1).map((outcome) => outcome.id))
    }))
  await updateColumn(f.deps, f.viewer, 'venues', columns[0]!.id, { required: true })
  const refused = await insert(f, [{ seats: '2' }])
  assert.equal(refused.outcomes[0]!.error?.code, 'required_value')
})

dbTest('turning on unique is refused while values repeat, with examples and row ids', async (t) => {
  const f = await tablesFixture(t)
  const { columns } = await venues(f)
  await insert(f, [{ name: 'A' }, { name: 'A' }, { name: 'B' }])
  await assert.rejects(updateColumn(f.deps, f.viewer, 'venues', columns[0]!.id, { unique: true }),
    refusedWith('repeated_values', (refusal) => {
      assert.equal(refusal.count, 2)
      assert.deepEqual(refusal.examples, ['A'])
      assert.equal((refusal.rowIds as string[]).length, 2)
    }))
  await updateColumn(f.deps, f.viewer, 'venues', columns[1]!.id, { unique: true })
  const written = await insert(f, [{ name: 'C', seats: '5' }, { name: 'D', seats: '5' }])
  assert.equal(written.outcomes[0]!.status, 'accepted')
  assert.equal(written.outcomes[1]!.error?.code, 'duplicate_value')
})

dbTest('a removed column leaves the table and comes back with its values', async (t) => {
  const f = await tablesFixture(t)
  const { columns } = await venues(f)
  await insert(f, [{ name: 'A', seats: '10' }])
  await removeColumn(f.deps, f.viewer, 'venues', columns[1]!.id)
  assert.deepEqual((await getTable(f.deps, f.viewer, 'venues')).columns.map((column) => column.key), ['name', 'kind'])
  await addColumn(f.deps, f.viewer, 'venues', { name: 'Seats', kind: 'integer' })
  const restored = await restoreColumn(f.deps, f.viewer, 'venues', columns[1]!.id)
  assert.equal(restored.column.key, 'seats_2')
  assert.deepEqual(await valuesOf(f, 'seats_2'), ['10'])
})

dbTest('a deleted table is gone from the list and by key, and is restored with its rows', async (t) => {
  const f = await tablesFixture(t)
  const { table } = await venues(f)
  await insert(f, [{ name: 'A' }])
  await deleteTable(f.deps, f.viewer, table.id)
  assert.deepEqual((await listTables(f.deps, f.viewer)).tables, [])
  await assert.rejects(getTable(f.deps, f.viewer, 'venues'), refusedWith('not_available'))
  await createTable(f.deps, f.viewer, { name: 'Venues' })
  const restored = await restoreTable(f.deps, f.viewer, table.id)
  assert.equal(restored.table.key, 'venues_2')
  assert.equal(restored.table.rowCount, 1)
})

dbTest('quotas: tables per team, columns per table, rows per table', async (t) => {
  const f = await tablesFixture(t, { maxTables: 2, maxColumns: 3, maxRows: 2 })
  await venues(f)
  await createTable(f.deps, f.viewer, { name: 'Second' })
  await assert.rejects(createTable(f.deps, f.viewer, { name: 'Third' }), refusedWith('limit_tables'))
  await assert.rejects(addColumn(f.deps, f.viewer, 'venues', { name: 'Fourth', kind: 'text' }),
    refusedWith('limit_columns'))
  await insert(f, [{ name: 'A' }, { name: 'B' }])
  await assert.rejects(insert(f, [{ name: 'C' }]), refusedWith('limit_rows'))
  const raw = await f.connections.withTeamDatabase(f.team.id, 'read', async ({ client }) =>
    (await client.query<{ n: string }>(`SELECT count(*)::text AS n FROM td.tables WHERE ${quoteIdent('key')} = $1`,
      ['venues'])).rows[0]!.n)
  assert.equal(raw, '1')
})
