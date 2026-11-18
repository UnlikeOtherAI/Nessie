import assert from 'node:assert/strict'

import type { TableColumnDefinition, TableImportMappingEntry } from '@nessie/schemas'

import {
  createTable, exportTable, getTable, isTeamDataRefusal, writeRows, type TableImportCell,
} from '../src/index.js'
import { bytesOf, parseCsv, readWorkbook } from './support/files.js'
import { csvSource, memorySource } from './support/import-source.js'
import { cleanQueue, run, start } from './support/imports.js'
import { dbTest, tablesFixture, type TablesFixture } from './tables-fixture.js'

// Export against a real team database, and every type round-tripped: what a
// table exports, imported into a new table with the same columns, exports
// the same again, through CSV and through Excel.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "Export"

const COLUMNS: TableColumnDefinition[] = [
  { name: 'Name', kind: 'text' },
  { name: 'Email', kind: 'text', options: { format: 'email' } },
  { name: 'Visits', kind: 'integer' },
  { name: 'Spend', kind: 'decimal' },
  { name: 'Active', kind: 'boolean' },
  { name: 'Since', kind: 'date' },
  { name: 'Seen', kind: 'instant' },
  { name: 'Stage', kind: 'enum', options: { choices: [{ code: 'new', label: 'New' }, { code: 'won', label: 'Won' }] } },
]

const contacts = async (f: TablesFixture) => {
  await createTable(f.deps, f.viewer, { name: 'Contacts', columns: COLUMNS })
  await writeRows(f.deps, f.viewer, { table: 'contacts', mode: 'insert', rows: [
    { values: { name: 'Ada, "the first"', email: 'ada@example.com', visits: 3, spend: 12.5, active: true,
      since: '2026-02-28', seen: '2026-11-17T09:30:00.25Z', stage: 'won' } },
    { values: { name: 'Bob', email: null, visits: -1, spend: '0.1', active: false, since: null, seen: null,
      stage: 'new' } },
    { values: { name: 'Cy\nwith a line', visits: null, spend: null, active: null } },
  ] })
}

const csvOf = async (f: TablesFixture, table: string, query?: unknown) =>
  (await bytesOf((await exportTable(f.deps, f.viewer, { table, format: 'csv',
    ...(query === undefined ? {} : { query }) })).body)).toString('utf8')

const sameColumns = (headings: readonly string[]): TableImportMappingEntry[] =>
  COLUMNS.map((column, index) => ({ source: index, heading: headings[index]!, column }))

/** Import `rows` into a new table with the contacts' columns, and answer that table's CSV export. */
const reimport = async (f: TablesFixture, name: string, source: ReturnType<typeof csvSource>, sheet?: string) => {
  const headings = (await (async () => {
    for await (const row of source.rows(sheet ?? null)) return row.map(String)
    return []
  })())
  const started = await start(f, { source, name, mapping: sameColumns(headings),
    ...(sheet === undefined ? {} : { sheet }) })
  const done = await run(f, started.id, source)
  assert.equal(done?.state, 'done')
  assert.deepEqual(done?.skipped, [], 'every exported value imports again')
  return csvOf(f, started.tableId)
}

dbTest('a CSV export writes the served values, labels for choices, and empty cells empty', async (t) => {
  const f = await tablesFixture(t)
  await contacts(f)
  const file = await exportTable(f.deps, f.viewer, { table: 'contacts', format: 'csv' })
  assert.equal(file.filename, 'Contacts.csv')
  assert.equal(file.mime, 'text/csv; charset=utf-8')
  assert.equal(file.rows, 3)
  const text = (await bytesOf(file.body)).toString('utf8')
  assert.ok(text.startsWith('﻿Name,Email,'))
  assert.deepEqual(parseCsv(text), [
    ['Name', 'Email', 'Visits', 'Spend', 'Active', 'Since', 'Seen', 'Stage'],
    ['Ada, "the first"', 'ada@example.com', '3', '12.5', 'true', '2026-02-28', '2026-11-17T09:30:00.25Z', 'Won'],
    ['Bob', '', '-1', '0.1', 'false', '', '', 'New'],
    ['Cy\nwith a line', '', '', '', '', '', '', ''],
  ])
})

dbTest('every type round-trips through CSV', async (t) => {
  const f = await tablesFixture(t)
  cleanQueue(t, f)
  await contacts(f)
  const original = await csvOf(f, 'contacts')
  const rows: TableImportCell[][] = parseCsv(original)
  assert.equal(await reimport(f, 'Again', csvSource(rows)), original, 'the same columns export the same file')
})

dbTest('an Excel export writes numbers as numbers, dates as dates, and round-trips every type', async (t) => {
  const f = await tablesFixture(t)
  cleanQueue(t, f)
  await contacts(f)
  const file = await exportTable(f.deps, f.viewer, { table: 'contacts', format: 'xlsx' })
  assert.equal(file.filename, 'Contacts.xlsx')
  const { raw, rows } = await readWorkbook(await bytesOf(file.body))
  const ada = raw[1]!
  assert.equal(ada[2], 3)
  assert.equal(ada[3], 12.5, 'a decimal is a number')
  assert.equal(ada[4], true)
  assert.ok(ada[5] instanceof Date && ada[5].toISOString() === '2026-02-28T00:00:00.000Z', 'a date is a date')
  assert.ok(ada[6] instanceof Date && ada[6].toISOString() === '2026-11-17T09:30:00.250Z')
  assert.equal(ada[7], 'Won')
  assert.equal(raw[2]![1], null, 'an empty cell is empty')
  assert.equal(await reimport(f, 'Booked', memorySource({ Contacts: rows }), 'Contacts'), await csvOf(f, 'contacts'))
})

dbTest('an export runs a query without its page limit, or summarises, and refuses a query that breaks a rule', async (t) => {
  const f = await tablesFixture(t)
  await createTable(f.deps, f.viewer, { name: 'Codes', columns: [{ name: 'Code', kind: 'text' },
    { name: 'Group', kind: 'integer' }] })
  for (let batch = 0; batch < 9; batch += 1) {
    await writeRows(f.deps, f.viewer, { table: 'codes', mode: 'insert', rows: Array.from({ length: 500 }, (_, index) =>
      ({ values: { code: `c${batch * 500 + index}`, group: (batch * 500 + index) % 3 } })) })
  }
  assert.equal((await getTable(f.deps, f.viewer, 'codes')).table.rowCount, 4_500)
  const all = parseCsv(await csvOf(f, 'codes'))
  assert.equal(all.length, 4_501, 'more than two pages, every row once')
  assert.equal(new Set(all.slice(1).map((row) => row[0])).size, 4_500)
  const filtered = parseCsv(await csvOf(f, 'codes', { version: '0', mode: 'records', from: 'codes', take: 10,
    where: { kind: 'predicate', field: 'group', op: 'eq', value: 1 }, order: [{ by: 'code', dir: 'desc' }],
    select: ['code'] }))
  assert.equal(filtered.length, 1 + 1_500, 'take is a page size, not a limit, for an export')
  assert.deepEqual(filtered[0], ['Code'])
  const sorted = filtered.slice(1).map((row) => row[0]!)
  assert.deepEqual(sorted, [...sorted].sort().reverse(), 'in the query\'s order')
  const groups = parseCsv(await csvOf(f, 'codes', { version: '0', mode: 'aggregate', from: 'codes', take: 1,
    dimensions: [{ kind: 'field', field: 'group' }], metrics: [{ id: 'rows', op: 'count' }] }))
  assert.deepEqual(groups, [['Group', 'rows'], ['0', '1500'], ['1', '1500'], ['2', '1500']])
  await assert.rejects(exportTable(f.deps, f.viewer, { table: 'codes', format: 'csv',
    query: { version: '0', mode: 'records', from: 'codes', take: 1, select: ['colour'] } }),
  (error) => isTeamDataRefusal(error, 'unknown_field'))
  await assert.rejects(exportTable(f.deps, f.viewer, { table: 'missing', format: 'csv' }),
    (error) => isTeamDataRefusal(error, 'not_available'))
})
