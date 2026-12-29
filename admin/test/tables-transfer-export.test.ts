import assert from 'node:assert/strict'
import test from 'node:test'

import type { TableQuery } from '@nessie/schemas'
import {
  exportChoices, exportRequest, rowIdsWhere, targetCount,
} from '../src/components/features/tables/transfer/export-request'

// What Export sends for the rows showing, the whole table, the ticked rows and a question's answer.

const showing: TableQuery = { version: '0', mode: 'records', from: 'venues', select: ['name', 'town'],
  where: { kind: 'predicate', field: 'town', op: 'eq', value: 'York' }, take: 200 }

test('the whole table sends no query, and the rows showing send the grid\'s own', () => {
  assert.deepEqual(exportRequest({ what: 'whole', format: 'csv', tableKey: 'venues', showing, target: null }),
    { format: 'csv' })
  assert.deepEqual(exportRequest({ what: 'showing', format: 'xlsx', tableKey: 'venues', showing, target: null }),
    { format: 'xlsx', query: showing })
})

test('ticked rows are named by id in sets of 100, keeping the columns shown', () => {
  const ids = Array.from({ length: 250 }, (_, index) => `r-${index}`)
  const request = exportRequest({ what: 'chosen', format: 'xlsx', tableKey: 'venues', showing,
    target: { kind: 'ids', ids } })
  assert.ok(request)
  assert.equal(request.query?.mode, 'records')
  const where = request.query?.where
  assert.equal(where?.kind, 'or')
  assert.deepEqual(where?.kind === 'or' ? where.items.map((item) => item.kind === 'predicate' && 'values' in item
    ? item.values.length : 0) : [], [100, 100, 50])
  assert.deepEqual(request.query?.mode === 'records' ? request.query.select : undefined, ['name', 'town'])
  assert.deepEqual(rowIdsWhere(['r-1']), { kind: 'predicate', field: 'id', op: 'in', values: ['r-1'] })
  assert.equal(targetCount({ kind: 'ids', ids }), 250)
})

test('a selection past 16 sets retains every ID and the view order', () => {
  const ids = Array.from({ length: 1601 }, (_, index) => `r-${index}`)
  const order = [{ by: 'town', dir: 'desc' as const }]
  const request = exportRequest({ what: 'chosen', format: 'xlsx', tableKey: 'venues', showing: { ...showing, order },
    target: { kind: 'ids', ids } })
  assert.ok(request)
  const sets = Array.from({ length: 16 }, (_, index) => ({
    kind: 'predicate', field: 'id', op: 'in', values: ids.slice(index * 100, (index + 1) * 100),
  }))
  const where = { kind: 'or', items: [{ kind: 'or', items: sets },
    { kind: 'predicate', field: 'id', op: 'in', values: ['r-1600'] }] }
  assert.deepEqual(request.query, { ...showing, where, order })
})

test('a missing or oversized selection never produces a partial or whole-table export', () => {
  const chosen = { what: 'chosen', format: 'csv', tableKey: 'venues', showing } as const
  assert.equal(exportRequest({ ...chosen, target: null }), null)
  assert.equal(rowIdsWhere([]), null)
  assert.equal(rowIdsWhere(Array.from({ length: 6001 }, (_, index) => String(index))), null)
  const ids = Array.from({ length: 1000 }, (_, index) => `${'é'.repeat(16)}-${index}`)
  assert.equal(exportRequest({ ...chosen, target: { kind: 'ids', ids } }), null)
})

test('every row a filter matched, and the rows a counted answer counted, export as rows', () => {
  const where = { kind: 'predicate', field: 'email', op: 'isNotNull' } as const
  const byFilter = exportRequest({ what: 'chosen', format: 'csv', tableKey: 'venues', showing,
    target: { kind: 'where', where, search: 'kettle', count: 312 } })
  assert.ok(byFilter)
  assert.deepEqual(byFilter.query, { version: '0', mode: 'records', from: 'venues', where, search: 'kettle',
    select: ['name', 'town'], take: 200 })
  const counted: TableQuery = { version: '0', mode: 'aggregate', from: 'venues', where, dimensions: [],
    metrics: [{ id: 'n', op: 'count' }], take: 1 }
  const answer = exportRequest({ what: 'chosen', format: 'csv', tableKey: 'venues', showing,
    target: { kind: 'query', query: counted, count: 434 } })
  assert.ok(answer)
  assert.deepEqual(answer.query, { version: '0', mode: 'records', from: 'venues', where, take: 200 })
  assert.equal(targetCount({ kind: 'query', query: counted, count: null }), null)
})

test('with the default view and no selection, Export offers only the whole table', () => {
  assert.deepEqual(exportChoices({ target: false, offersViewExport: false }), ['whole'])
  assert.deepEqual(exportChoices({ target: false, offersViewExport: true }), ['showing', 'whole'])
  assert.deepEqual(exportChoices({ target: true, offersViewExport: false }), ['chosen', 'whole'])
  assert.deepEqual(exportChoices({ target: true, offersViewExport: true }), ['chosen', 'showing', 'whole'])
})
