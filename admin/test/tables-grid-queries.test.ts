import assert from 'node:assert/strict'
import test from 'node:test'

import {
  TableQuerySchema, TableWriteRowsRequestSchema, type TableColumn, type TablePredicate, type TableQuery,
} from '@nessie/schemas'
import { buildFooterQuery, footerChoices, footerValue } from '../src/components/features/tables/grid/footer-query'
import { blockToClipboard, parseClipboardBlock, planPaste } from '../src/components/features/tables/grid/paste'
import {
  deleteRequests, filterTarget, restoreRequests, rowIdsPredicate, toggleRow,
} from '../src/components/features/tables/grid/row-selection'
import { groupFilter, nextBucketDay } from '../src/components/features/tables/grid/summary-filter'

let position = 0
const column = (key: string, kind: TableColumn['kind'], options: Record<string, unknown> = {}): TableColumn => {
  position += 1
  return {
    id: `7e000000-0000-4000-8000-${String(position).padStart(12, '0')}`, key, name: key, description: '',
    required: false, unique: false, position, createdAt: '2026-11-01T00:00:00Z', createdBy: 'user:a', removedAt: null,
    removedBy: null, kind, options,
  } as unknown as TableColumn
}
const name = column('name', 'text', { format: 'plain' })
const email = column('email', 'text', { format: 'email' })
const capacity = column('capacity', 'integer')
const opened = column('opened', 'date')
const researched = column('researched', 'boolean')
const columns = [name, email, capacity, opened, researched]
const town: TablePredicate = {
  kind: 'predicate', field: 'name', op: 'contains', value: 'Kettle', caseInsensitive: true,
}
const rowsQuery: TableQuery = { version: '0', mode: 'records', from: 'venues', where: town, search: 'quay',
  order: [{ by: 'name', dir: 'asc' }], select: ['name', 'capacity'], take: 200 }

test('each column offers the counts; numbers add the figures and dates their ends', () => {
  assert.deepEqual(footerChoices(name), ['none', 'filled', 'empty', 'unique'])
  assert.deepEqual(footerChoices(capacity), ['none', 'filled', 'empty', 'unique', 'sum', 'avg', 'min', 'max'])
  assert.deepEqual(footerChoices(opened), ['none', 'filled', 'empty', 'unique', 'min', 'max'])
})

test('the footer is one aggregate over the same filter and search as the rows, and none without a total', () => {
  assert.equal(buildFooterQuery(rowsQuery, columns, {}), null)
  assert.equal(buildFooterQuery(rowsQuery, columns, { name: 'none' }), null)
  const plan = buildFooterQuery(rowsQuery, columns, { email: 'filled', capacity: 'sum', opened: 'max', name: 'unique',
    researched: 'empty' })
  assert.ok(plan)
  assert.deepEqual(plan.query, {
    version: '0', mode: 'aggregate', from: 'venues', where: town, search: 'quay', dimensions: [], take: 1,
    metrics: [
      { id: 'f0', op: 'countDistinct', field: 'name' },
      { id: 'f1', op: 'count', where: { kind: 'predicate', field: 'email', op: 'isNotNull' } },
      { id: 'f2', op: 'sum', field: 'capacity' },
      { id: 'f3', op: 'max', field: 'opened' },
      { id: 'f4', op: 'count', where: { kind: 'predicate', field: 'researched', op: 'isNull' } },
    ],
  })
  assert.equal(TableQuerySchema.safeParse(plan.query).success, true)
  assert.equal(footerValue([{ f2: 1_240 }], plan, 'capacity'), 1_240)
  assert.equal(footerValue([{ f2: 1_240 }], plan, 'town'), undefined)
})

test('a total a column cannot have, and the footer under a summary, ask nothing', () => {
  assert.equal(buildFooterQuery(rowsQuery, columns, { name: 'sum' }), null)
  const summary: TableQuery = { version: '0', mode: 'aggregate', from: 'venues', dimensions: [],
    metrics: [{ id: 'rows', op: 'count' }], take: 1000 }
  assert.equal(buildFooterQuery(summary, columns, { capacity: 'sum' }), null)
})

test('a clipboard block is read as a spreadsheet writes it: tabs, line breaks and quoted cells', () => {
  assert.deepEqual(parseClipboardBlock('one'), [['one']])
  assert.deepEqual(parseClipboardBlock('a\tb\r\nc\td\n'), [['a', 'b'], ['c', 'd']])
  assert.deepEqual(parseClipboardBlock('"two\nlines"\t"say ""hi"""'), [['two\nlines', 'say "hi"']])
  assert.deepEqual(parseClipboardBlock('a\t\tc'), [['a', '', 'c']])
  const block = [['The "Copper" Kettle', '12'], ['line\none', '']]
  assert.deepEqual(parseClipboardBlock(blockToClipboard(block)), block)
})

const rows = [
  { id: 'r1', version: 3, values: { name: 'Kettle', capacity: 40 } },
  { id: 'r2', version: 1, values: { name: 'Quay', capacity: 12 } },
]
const yesNo = { yes: 'Yes', no: 'No' }

test('a pasted block lands on the rows shown, one update per row with its version; it never adds rows', () => {
  const plan = planPaste({ block: [['Anchor', '50'], ['Harbour', 'lots'], ['Extra', '1']], at: { row: 0, col: 0 },
    rows, columns: [name, capacity], locale: 'en-GB', yesNo })
  assert.deepEqual(plan.rows, [
    { id: 'r1', values: { name: 'Anchor', capacity: 50 }, ifVersion: 3 },
    { id: 'r2', values: { name: 'Harbour' }, ifVersion: 1 },
  ])
  assert.equal(plan.skipped, 1)
  assert.equal(plan.outside, 2)
  const request = { table: 'venues', mode: 'update' as const, rows: plan.rows }
  assert.equal(TableWriteRowsRequestSchema.safeParse(request).success, true)
})

test('one cell pasted over a selected block fills every cell of it', () => {
  const plan = planPaste({ block: [['9']], at: { row: 0, col: 0 }, fill: { rows: 2, cols: 1 }, rows,
    columns: [capacity], locale: 'en-GB', yesNo })
  assert.deepEqual(plan.rows.map((row) => row.values), [{ capacity: 9 }, { capacity: 9 }])
})

test('ticked rows are deleted by id in calls of 500, and put back the same way', () => {
  const ids = new Set(Array.from({ length: 1_201 }, (_, index) => `r${index}`))
  const requests = deleteRequests({ selection: { kind: 'ids', ids }, tableKey: 'venues', where: null, search: '' })
  assert.deepEqual(requests?.map((request) => request.mode === 'delete' ? request.ids.length : -1), [500, 500, 201])
  for (const request of requests ?? []) assert.equal(TableWriteRowsRequestSchema.safeParse(request).success, true)
  assert.deepEqual(restoreRequests('venues', [...ids]).length, 3)
})

test('every row a filter matches is one deleteWhere with the count the person saw, the search included', () => {
  const [request] = deleteRequests({ selection: { kind: 'all', count: 312 }, tableKey: 'venues', where: town,
    search: ' quay ' }) ?? []
  assert.deepEqual(request, { table: 'venues', mode: 'deleteWhere', expectedCount: 312, where: town, search: 'quay' })
  assert.equal(TableWriteRowsRequestSchema.safeParse(request).success, true)
  assert.deepEqual(filterTarget(null, ''), { where: { kind: 'predicate', field: 'id', op: 'isNotNull' } })
  assert.deepEqual(filterTarget(null, 'quay'), { where: { kind: 'predicate', field: 'id', op: 'isNotNull' },
    search: 'quay' }, 'a table with no text column still carries the search; the server matches nothing')
  assert.equal(deleteRequests({ selection: { kind: 'all', count: 50_001 }, tableKey: 'venues', where: null,
    search: '' }), null, 'past 50,000 rows a filter write is refused before it is sent')
})

test('unticking one row of "every row" keeps the others that are loaded ticked', () => {
  const next = toggleRow({ kind: 'all', count: 3 }, 'r2', ['r1', 'r2', 'r3'])
  assert.deepEqual(next.kind === 'ids' ? [...next.ids] : [], ['r1', 'r3'])
})

test('"Show these rows" asks for the first 100 of the rows named', () => {
  const ids = Array.from({ length: 140 }, (_, index) => `r${index}`)
  const where = rowIdsPredicate(ids)
  assert.equal(where.kind === 'predicate' && where.op === 'in' ? where.values.length : 0, 100)
})

test('opening a summary\'s group adds one condition per grouping column to the filter', () => {
  const where = groupFilter({ where: town, group: { category: 'food', opened_month: '2026-02-01', rows: 4 },
    dimensions: [{ kind: 'field', field: 'category' }, { kind: 'timeBucket', field: 'opened', grain: 'month',
      id: 'opened_month' }] })
  assert.deepEqual(where, { kind: 'and', items: [
    town,
    { kind: 'predicate', field: 'category', op: 'eq', value: 'food' },
    { kind: 'and', items: [
      { kind: 'predicate', field: 'opened', op: 'gte', value: '2026-02-01' },
      { kind: 'predicate', field: 'opened', op: 'lt', value: '2026-03-01' },
    ] },
  ] })
  assert.deepEqual(groupFilter({ where: null, group: { town: null }, dimensions: [{ kind: 'field', field: 'town' }] }),
    { kind: 'predicate', field: 'town', op: 'isNull' })
  assert.equal(nextBucketDay('2026-12-28', 'week'), '2027-01-04')
  assert.equal(nextBucketDay('2026-01-01', 'year'), '2027-01-01')
})
