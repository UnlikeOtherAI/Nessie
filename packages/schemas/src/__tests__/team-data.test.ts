import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  TABLE_QUERY_LIMITS,
  TableColumnDefinitionSchema,
  TableColumnSchema,
  TableColumnKeySchema,
  TableCreateRequestSchema,
  TableListResponseSchema,
  TableQueryDraftResponseSchema,
  TableQuerySchema,
  TableRefusalSchema,
  TableViewSchema,
  TableWriteRowsRequestSchema,
  tablePredicateShape,
  type TablePredicate,
} from '../team-data.js'

const leaf = (field = 'email'): TablePredicate =>
  ({ kind: 'predicate', field, op: 'eq', value: 'a@b.cz', caseInsensitive: true })

const records = (extra: Record<string, unknown> = {}) =>
  ({ version: '0', mode: 'records', from: 'venues', take: 200, ...extra })

const refusalOf = (result: ReturnType<typeof TableQuerySchema.safeParse>): string | undefined => {
  if (result.success) return undefined
  const params = result.error.issues.find((issue) => issue.code === 'custom')
  return (params as { params?: { refusal?: string } } | undefined)?.params?.refusal
}

describe('columns', () => {
  it('reserves the readable row fields', () => {
    for (const key of ['id', 'created_at', 'updated_at', 'created_by', 'updated_by', 'Email', '1x', '']) {
      assert.equal(TableColumnKeySchema.safeParse(key).success, false, key)
    }
    assert.equal(TableColumnKeySchema.safeParse('email_2').success, true)
  })

  it('gives each kind its own options, and a text column its format', () => {
    const text = TableColumnDefinitionSchema.parse({ name: 'Email', kind: 'text', options: {} })
    assert.deepEqual(text.options, { format: 'plain' })
    assert.equal(TableColumnDefinitionSchema.safeParse({ name: 'N', kind: 'decimal', options: { scale: 11 } }).success, false)
    assert.equal(TableColumnDefinitionSchema.safeParse({ name: 'S', kind: 'enum' }).success, false)
    assert.equal(TableColumnDefinitionSchema.safeParse({ name: 'S', kind: 'enum',
      options: { choices: [{ code: 'new', label: 'New' }, { code: 'new', label: 'Again' }] } }).success, false)
    assert.equal(TableColumnDefinitionSchema.safeParse({ name: 'B', kind: 'boolean', options: { format: 'plain' } })
      .success, false)
  })

  it('serves a column whose options always suit its kind', () => {
    const base = { id: '0f8fad5b-d9cb-469f-a165-70867728950e', key: 'done', name: 'Done', description: '',
      required: false, unique: false, position: 1, createdAt: '2026-11-17T09:30:00Z', createdBy: 'system',
      removedAt: null, removedBy: null }
    assert.deepEqual(TableColumnSchema.parse({ ...base, kind: 'boolean', options: {} }).options, {})
    assert.equal(TableColumnSchema.safeParse({ ...base, kind: 'text', options: {} }).success, false)
  })

  it('creates a table with a name and its columns', () => {
    assert.ok(TableCreateRequestSchema.parse({ name: 'Venues', description: 'One venue we might sell to',
      columns: [{ name: 'Name', kind: 'text' }, { name: 'Done', kind: 'boolean' }] }))
    assert.equal(TableCreateRequestSchema.safeParse({ name: '' }).success, false)
  })
})

describe('the query document', () => {
  it('accepts records and aggregate queries', () => {
    assert.ok(TableQuerySchema.parse(records({ select: ['name', 'email'], where: { kind: 'and', items: [leaf(),
      { kind: 'predicate', field: 'phone', op: 'isNotNull' },
      { kind: 'predicate', field: 'email', op: 'notInTable', table: 'protected', column: 'email' },
      { kind: 'predicate', field: 'created_at', op: 'inLast', amount: 30, unit: 'day' }] },
    order: [{ by: 'name', dir: 'asc' }] })))
    assert.ok(TableQuerySchema.parse({ version: '0', mode: 'aggregate', from: 'venues', take: 100,
      dimensions: [{ kind: 'field', field: 'city' }, { kind: 'timeBucket', field: 'created_at', grain: 'month', id: 'month' }],
      metrics: [{ id: 'venues', op: 'count' }, { id: 'with_email', op: 'count', where: { kind: 'predicate', field: 'email',
        op: 'isNotNull' } }, { id: 'spend', op: 'sum', field: 'spend' }],
      having: { kind: 'predicate', metric: 'venues', op: 'gt', value: 1 } }))
  })

  it('refuses unknown operators, extra keys, and SQL in a key', () => {
    assert.equal(TableQuerySchema.safeParse(records({ where: { kind: 'predicate', field: 'x', op: 'like', value: 'a%' } }))
      .success, false)
    assert.equal(TableQuerySchema.safeParse(records({ where: { ...leaf(), sql: '1=1' } })).success, false)
    assert.equal(TableQuerySchema.safeParse(records({ from: 'venues; drop table x' })).success, false)
    assert.equal(TableQuerySchema.safeParse(records({ where: leaf('email" OR 1=1 --') })).success, false)
    assert.equal(TableQuerySchema.safeParse(records({ take: 1_001 })).success, false)
  })

  it('names the JSON path of a bad leaf deep in the tree', () => {
    const result = TableQuerySchema.safeParse(records({ where: { kind: 'and',
      items: [leaf(), { kind: 'or', items: [leaf(), { kind: 'predicate', field: 'x', op: 'in', values: [] }] }] } }))
    assert.equal(result.success, false)
    assert.deepEqual(result.error?.issues[0]?.path, ['where', 'items', 1, 'items', 1, 'values'])
  })

  it('keeps the structural limits', () => {
    const values = Array.from({ length: TABLE_QUERY_LIMITS.maxInValues + 1 }, (_, index) => index)
    assert.equal(TableQuerySchema.safeParse(records({ where: { kind: 'predicate', field: 'n', op: 'in', values } }))
      .success, false)
    const items = Array.from({ length: TABLE_QUERY_LIMITS.maxBooleanItems + 1 }, () => leaf())
    assert.equal(TableQuerySchema.safeParse(records({ where: { kind: 'and', items } })).success, false)

    const deepest: TablePredicate = { kind: 'and', items: [{ kind: 'or', items: [{ kind: 'and', items: [leaf()] }] }] }
    assert.deepEqual(tablePredicateShape(deepest), { nodes: 4, depth: 2 })
    assert.equal(TableQuerySchema.safeParse(records({ where: deepest })).success, true)
    const tooDeep = { kind: 'and', items: [{ kind: 'or', items: [{ kind: 'and', items: [{ kind: 'not', item: leaf() }] }] }] }
    assert.equal(refusalOf(TableQuerySchema.safeParse(records({ where: tooDeep }))), 'too_deep')

    const many = { kind: 'and', items: Array.from({ length: 16 }, () => ({ kind: 'or', items: [leaf(), leaf(), leaf()] })) }
    assert.equal(refusalOf(TableQuerySchema.safeParse(records({ where: many }))), 'too_many_nodes')

    const big = { kind: 'predicate', field: 'notes', op: 'contains', value: 'x'.repeat(TABLE_QUERY_LIMITS.maxDocumentBytes) }
    assert.equal(refusalOf(TableQuerySchema.safeParse(records({ where: big }))), 'document_too_large')
  })

  it('takes a search of 1 to 200 characters on both modes', () => {
    const aggregate = (search: string) => ({ version: '0', mode: 'aggregate', from: 'venues', take: 10,
      dimensions: [], metrics: [{ id: 'n', op: 'count' }], search })
    assert.equal(TableQuerySchema.safeParse(records({ search: 'café' })).success, true)
    assert.equal(TableQuerySchema.safeParse(aggregate('x'.repeat(TABLE_QUERY_LIMITS.maxSearchLength))).success, true)
    assert.equal(TableQuerySchema.safeParse(records({ search: 'x'.repeat(201) })).success, false)
    assert.equal(TableQuerySchema.safeParse(aggregate('x'.repeat(201))).success, false)
    assert.equal(TableQuerySchema.safeParse(records({ search: '' })).success, false)
    assert.equal(TableQuerySchema.safeParse(records({ search: 7 })).success, false)
  })
})

describe('row writes', () => {
  it('takes each mode and its own fields', () => {
    for (const request of [
      { table: 'venues', mode: 'insert', rows: [{ values: { name: 'U Fleků', spend: '12.50' } }] },
      { table: 'venues', mode: 'update', rows: [{ id: 'r1', values: { done: true }, ifVersion: 3 }] },
      { table: 'venues', mode: 'upsert', on: 'email', rows: [{ values: { email: 'a@b.cz' } }] },
      { table: 'venues', mode: 'delete', ids: ['r1'], idempotencyKey: 'k' },
      { table: 'venues', mode: 'restore', ids: ['r1'] },
      { table: 'venues', mode: 'updateWhere', where: leaf(), set: { done: true }, expectedCount: 12 },
      { table: 'venues', mode: 'deleteWhere', where: leaf(), expectedCount: 0 },
      { table: 'venues', mode: 'deleteWhere', where: leaf(), search: 'york', expectedCount: 3 },
      { table: 'venues', mode: 'updateWhere', where: leaf(), search: 'york', set: { done: true }, expectedCount: 3 },
    ]) assert.ok(TableWriteRowsRequestSchema.parse(request), request.mode)
  })

  it('refuses more than 500 rows, a reserved column, and a filter write without its count', () => {
    const rows = Array.from({ length: 501 }, () => ({ values: { name: 'x' } }))
    assert.equal(TableWriteRowsRequestSchema.safeParse({ table: 't', mode: 'insert', rows }).success, false)
    assert.equal(TableWriteRowsRequestSchema.safeParse({ table: 't', mode: 'insert',
      rows: [{ values: { id: 'x' } }] }).success, false)
    assert.equal(TableWriteRowsRequestSchema.safeParse({ table: 't', mode: 'deleteWhere', where: leaf() }).success, false)
    assert.equal(TableWriteRowsRequestSchema.safeParse({ table: 't', mode: 'deleteWhere', where: leaf(), search: '',
      expectedCount: 0 }).success, false, 'an empty search is no search; leave it out')
    assert.equal(TableWriteRowsRequestSchema.safeParse({ table: 't', mode: 'deleteWhere', where: leaf(),
      search: 'x'.repeat(201), expectedCount: 0 }).success, false)
  })
})

describe('the API shapes', () => {
  it('lists a team with no database and refuses in one shape', () => {
    assert.ok(TableListResponseSchema.parse({ database: 'none', tables: [],
      limits: { maxTables: 200, maxColumns: 300, maxRows: 250_000, maxBytes: 2 ** 31 } }))
    assert.ok(TableRefusalSchema.parse({ code: 'count_mismatch', path: '/expectedCount',
      message: 'The filter matches 14 rows, not 12.', count: 14 }))
    assert.equal(TableRefusalSchema.safeParse({ code: 'made_up', path: '', message: 'x' }).success, false)
  })

  it('drafts a query, says why it cannot, or gives up', () => {
    assert.ok(TableQueryDraftResponseSchema.parse({ state: 'drafted', query: records() }))
    assert.ok(TableQueryDraftResponseSchema.parse({ state: 'cannot', reason: 'There is no city column.' }))
    assert.ok(TableQueryDraftResponseSchema.parse({ state: 'unavailable' }))
  })

  it('serves a view with the parts that named a removed column', () => {
    const view = { id: '0f8fad5b-d9cb-469f-a165-70867728950e', tableId: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
      name: 'Prague', query: records(), layout: { hiddenColumns: [], widths: {}, footer: {} }, position: 1,
      createdAt: '2026-11-17T09:00:00Z', createdBy: 'user:a', updatedAt: '2026-11-17T09:00:00Z', updatedBy: 'user:a' }
    const served = TableViewSchema.parse({ ...view, dropped: [{ path: '/where/items/1', ref: '#col-1' }] })
    assert.deepEqual(served.dropped, [{ path: '/where/items/1', ref: '#col-1' }])
    assert.equal(TableViewSchema.parse(view).dropped, undefined, 'an older server sends none')
    assert.equal(TableViewSchema.safeParse({ ...view, dropped: [{ path: '/x' }] }).success, false)
  })
})
