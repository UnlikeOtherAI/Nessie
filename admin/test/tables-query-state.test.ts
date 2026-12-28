import assert from 'node:assert/strict'
import test from 'node:test'

import { TableQuerySchema, type TablePredicate, type TableView } from '@nessie/schemas'
import {
  buildTableQuery, countConditions, EMPTY_TABLE_QUERY_PARTS, hasRefinement, isNarrowed, offersSaveView, partsFromQuery,
  offersViewExport, partsFromView,
  sameTableQueryParts, viewUpdateFromParts, type TableQueryParts,
} from '../src/components/features/tables/query-state'

const KEYS = ['name', 'town', 'category', 'email', 'capacity']
const town: TablePredicate = { kind: 'predicate', field: 'town', op: 'eq', value: 'Hollowmere', caseInsensitive: true }
const email: TablePredicate = { kind: 'predicate', field: 'email', op: 'isNotNull' }
const food: TablePredicate = { kind: 'predicate', field: 'category', op: 'in', values: ['food', 'cafe'] }

test('the Filter count is one per condition, however the conditions are grouped', () => {
  assert.equal(countConditions(null), 0)
  assert.equal(countConditions(town), 1)
  assert.equal(countConditions({ kind: 'and', items: [town, { kind: 'or', items: [email, food] }] }), 3)
  assert.equal(countConditions({ kind: 'not', item: email }), 1)
})

test('All rows asks for every row, a page of 200, and nothing else', () => {
  const query = buildTableQuery('venues', EMPTY_TABLE_QUERY_PARTS, KEYS)
  assert.deepEqual(query, { version: '0', mode: 'records', from: 'venues', take: 200 })
  assert.equal(TableQuerySchema.safeParse(query).success, true)
})

test('a sort or a hidden column changes an export even when every row matches', () => {
  const all = EMPTY_TABLE_QUERY_PARTS
  assert.equal(offersViewExport(all), false)
  assert.equal(offersViewExport({ ...all, search: '  ' }), false)
  assert.equal(offersViewExport({ ...all, search: 'Gull' }), true)
  assert.equal(offersViewExport({ ...all, order: [{ by: 'name', dir: 'desc' }] }), true)
  assert.equal(offersViewExport({ ...all, hidden: ['email'] }), true)
})

test('the filter, the sort, the search and the hidden columns all reach the rows query', () => {
  const parts: TableQueryParts = { ...EMPTY_TABLE_QUERY_PARTS, where: town, order: [{ by: 'name', dir: 'asc' }],
    hidden: ['email'], search: '  kettle  ' }
  const query = buildTableQuery('venues', parts, KEYS)
  assert.deepEqual(query, { version: '0', mode: 'records', from: 'venues',
    select: ['name', 'town', 'category', 'capacity'], where: town, search: 'kettle',
    order: [{ by: 'name', dir: 'asc' }], take: 200 })
  assert.equal(TableQuerySchema.safeParse(query).success, true)
})

test('a summary is an aggregate of up to 1,000 groups that keeps the filter and the search', () => {
  const parts: TableQueryParts = { ...EMPTY_TABLE_QUERY_PARTS, where: email, search: 'inn',
    summary: { dimensions: [{ kind: 'field', field: 'town' }], metrics: [{ id: 'rows', op: 'count' }] } }
  const query = buildTableQuery('venues', parts, KEYS)
  assert.equal(query.mode, 'aggregate')
  assert.equal(query.take, 1_000)
  assert.deepEqual(query.where, email)
  assert.equal(query.search, 'inn')
  assert.equal(TableQuerySchema.safeParse(query).success, true)
})

test('Save as a view is offered for a filter, a sort or a summary, and never for a search alone', () => {
  assert.equal(hasRefinement(EMPTY_TABLE_QUERY_PARTS), false)
  assert.equal(hasRefinement({ ...EMPTY_TABLE_QUERY_PARTS, search: 'kettle' }), false)
  assert.equal(hasRefinement({ ...EMPTY_TABLE_QUERY_PARTS, where: town }), true)
  assert.equal(hasRefinement({ ...EMPTY_TABLE_QUERY_PARTS, order: [{ by: 'town', dir: 'desc' }] }), true)
  assert.equal(hasRefinement({ ...EMPTY_TABLE_QUERY_PARTS,
    summary: { dimensions: [], metrics: [{ id: 'rows', op: 'count' }] } }), true)
})

test('the count reads "312 of 4,340" only when a filter or a search narrows the rows', () => {
  assert.equal(isNarrowed({ ...EMPTY_TABLE_QUERY_PARTS, order: [{ by: 'town', dir: 'asc' }] }), false)
  assert.equal(isNarrowed({ ...EMPTY_TABLE_QUERY_PARTS, search: '  ' }), false)
  assert.equal(isNarrowed({ ...EMPTY_TABLE_QUERY_PARTS, search: 'mill' }), true)
  assert.equal(isNarrowed({ ...EMPTY_TABLE_QUERY_PARTS, where: food }), true)
})

const view: TableView = {
  id: '00000000-0000-4000-8000-0000000000a1', tableId: '00000000-0000-4000-8000-0000000000b1',
  name: 'To research', position: 1,
  query: { version: '0', mode: 'records', from: 'venues', where: town, order: [{ by: 'name', dir: 'asc' }], take: 200 },
  layout: { hiddenColumns: ['capacity'], widths: { name: 240 }, footer: {} },
  createdAt: '2026-11-10T09:00:00.000Z', createdBy: 'user:a',
  updatedAt: '2026-11-10T09:00:00.000Z', updatedBy: 'user:a',
}

test('opening a view shows its filter, its sort and its hidden columns', () => {
  assert.deepEqual(partsFromView(view), { where: town, order: [{ by: 'name', dir: 'asc' }], hidden: ['capacity'],
    summary: null, search: '' })
  assert.deepEqual(partsFromView(null), EMPTY_TABLE_QUERY_PARTS)
  const aggregate = partsFromQuery({ version: '0', mode: 'aggregate', from: 'venues', dimensions: [],
    metrics: [{ id: 'rows', op: 'count' }], take: 10 })
  assert.deepEqual(aggregate.summary, { dimensions: [], metrics: [{ id: 'rows', op: 'count' }] })
})

test('Update with what is showing keeps the bar in the view and leaves its widths alone', () => {
  const parts = { ...partsFromView(view), where: email, hidden: ['email'] }
  const update = viewUpdateFromParts(view, 'venues', parts, KEYS)
  assert.deepEqual(update.query.where, email)
  assert.equal('select' in update.query, false, 'hidden columns are layout, not the saved query')
  assert.deepEqual(update.layout, { hiddenColumns: ['email'], widths: { name: 240 }, footer: {} })
})

test('a view is unchanged until the bar differs from it, spaces around the search aside', () => {
  const opened = partsFromView(view)
  assert.equal(sameTableQueryParts(opened, { ...opened }), true)
  assert.equal(sameTableQueryParts(opened, { ...opened, search: ' ' }), true)
  assert.equal(sameTableQueryParts(opened, { ...opened, where: null }), false)
})

test('Save as a view shows only when what is showing differs from the selected tab', () => {
  // All rows: a filter, a sort or a summary; never a search or hidden columns alone.
  assert.equal(offersSaveView(EMPTY_TABLE_QUERY_PARTS, null), false)
  assert.equal(offersSaveView({ ...EMPTY_TABLE_QUERY_PARTS, search: 'kettle' }, null), false)
  assert.equal(offersSaveView({ ...EMPTY_TABLE_QUERY_PARTS, where: town }, null), true)
  assert.equal(offersSaveView({ ...EMPTY_TABLE_QUERY_PARTS, order: [{ by: 'town', dir: 'asc' }] }, null), true)
  // A saved view as it was opened offers nothing, a search included.
  const opened = partsFromView(view)
  assert.equal(offersSaveView(opened, view), false)
  assert.equal(offersSaveView({ ...opened, search: 'mill' }, view), false)
  // Its filter, sort, summary or columns changed: offered.
  assert.equal(offersSaveView({ ...opened, where: email }, view), true)
  assert.equal(offersSaveView({ ...opened, order: [] }, view), true)
  assert.equal(offersSaveView({ ...opened, hidden: [] }, view), true)
  assert.equal(offersSaveView({ ...opened, summary: { dimensions: [{ kind: 'field', field: 'town' }],
    metrics: [{ id: 'rows', op: 'count' }] } }, view), true)
})
