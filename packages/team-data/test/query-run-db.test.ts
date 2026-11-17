import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'

import type { TableAggregateResult, TableRecordsResult } from '@nessie/schemas'

import {
  isTeamDataRefusal,
  runQuery,
  TableQueryRefusedError,
  type RunQueryContext,
  type TeamDbSession,
} from '../src/index.js'
import { catalogOf, protectedCatalog, venuesCatalog } from './support/query-catalog.js'
import {
  createPhysicalTable,
  databaseUrl,
  insertRows,
  openTeamDb,
  TEST_KEY_RING,
  type TeamDbFixture,
} from './support/team-db.js'

// The runner against a real team database: filters, search, ordering,
// lookups, relative time and aggregates give the rows they promise; a cursor
// pages a table while rows are inserted; hostile strings change nothing.

const dbDescribe = databaseUrl ? describe : describe.skip

const venues = venuesCatalog()
const protectedList = protectedCatalog()
const items = catalogOf('items', [{ key: 'rank', kind: 'integer' }, { key: 'label', kind: 'text' }])
const context: RunQueryContext = {
  now: new Date('2026-11-17T09:30:00Z'),
  timeZone: 'Europe/Prague',
  otherTables: [protectedList, items],
  encryptionKeyRing: TEST_KEY_RING,
}

const VENUES = [
  { id: 'a', values: { name: 'Ábel', city: 'Brno', email: 'a@x.cz', status: 'open', seats: 10, spend: '12.50', vip: true,
    opened: '2026-11-02', visited: '2026-11-17T08:00:00Z' } },
  { id: 'b', values: { name: 'adam', city: 'brno', email: null, status: 'closed', seats: 3, spend: '0.10', vip: false,
    opened: '2026-10-15', visited: '2026-11-10T10:00:00Z' } },
  { id: 'c', values: { name: 'Zoe', email: 'Z@x.cz', status: 'open' } },
  { id: 'd', deleted: true, values: { name: 'Bob', city: 'Praha', email: 'b@x.cz', status: 'open' } },
  { id: 'e', values: { name: '50%_off', city: 'Ostrava', email: 'p@x.cz', status: 'open', seats: 7, spend: '1.25' } },
]

dbDescribe('runQuery against a team database', () => {
  let db: TeamDbFixture
  const read = <T>(fn: (session: TeamDbSession) => Promise<T>): Promise<T> =>
    db.connections.withTeamDatabase(db.teamId, 'read', fn)
  const records = async (extra: Record<string, unknown>, catalog = venues): Promise<TableRecordsResult> =>
    await read((session) => runQuery(session, { version: '0', mode: 'records', from: catalog.table.key, take: 100,
      ...extra }, catalog, context)) as TableRecordsResult
  const ids = async (extra: Record<string, unknown>): Promise<string[]> =>
    (await records(extra)).rows.map((row) => row.id)
  const where = (predicate: Record<string, unknown>) => ({ where: { kind: 'predicate', ...predicate } })

  before(async () => {
    db = await openTeamDb()
    await db.write(async (client) => {
      for (const catalog of [venues, protectedList, items]) await createPhysicalTable(client, catalog)
      await insertRows(client, venues, VENUES)
      await insertRows(client, protectedList, [{ id: 'p1', values: { email: 'P@X.CZ', seats: 1 } }])
    })
  })
  after(async () => db?.close())

  it('reads live rows in creation order and decodes every kind', async () => {
    const page = await records({})
    assert.deepEqual(page.rows.map((row) => row.id), ['a', 'b', 'c', 'e'])
    assert.equal(page.total, 4)
    assert.equal(page.cursor, undefined)
    assert.equal(page.anchor, '2026-11-17T09:30:00.000Z')
    assert.deepEqual(page.rows[0], { id: 'a', version: 1, values: { name: 'Ábel', email: 'a@x.cz', city: 'Brno',
      status: 'open', seats: 10, spend: '12.50', vip: true, opened: '2026-11-02', visited: '2026-11-17T08:00:00Z' } })
    assert.equal(page.rows[2]?.values.city, null)
    const reserved = await records({ select: ['id', 'created_at', 'created_by'], take: 1 })
    assert.deepEqual(reserved.rows[0]?.values, { id: 'a', created_at: '2026-11-01T00:00:00Z', created_by: 'user:test' })
  })

  it('matches text exactly or whatever the capitals, and empty cells only by isNull', async () => {
    assert.deepEqual(await ids(where({ field: 'city', op: 'eq', value: 'Brno' })), ['a'])
    assert.deepEqual(await ids(where({ field: 'city', op: 'eq', value: 'BRNO', caseInsensitive: true })), ['a', 'b'])
    assert.deepEqual(await ids(where({ field: 'city', op: 'ne', value: 'Brno' })), ['b', 'e'])
    assert.deepEqual(await ids({ where: { kind: 'not', item: { kind: 'predicate', field: 'city', op: 'eq',
      value: 'Brno' } } }), ['b', 'e'])
    assert.deepEqual(await ids(where({ field: 'city', op: 'isNull' })), ['c'])
    assert.deepEqual(await ids(where({ field: 'seats', op: 'notIn', values: [10] })), ['b', 'e'])
  })

  it('treats contains and startsWith literally, and searches every text column', async () => {
    assert.deepEqual(await ids(where({ field: 'name', op: 'contains', value: '%' })), ['e'])
    assert.deepEqual(await ids(where({ field: 'name', op: 'startsWith', value: 'A', caseInsensitive: true })), ['b'])
    assert.deepEqual(await ids({ search: 'X.CZ' }), ['a', 'c', 'e'])
    assert.deepEqual(await ids({ search: 'ostr', ...where({ field: 'seats', op: 'gt', value: 5 }) }), ['e'])
  })

  it('orders text by ICU root collation, empty cells last both ways, ties by id', async () => {
    assert.deepEqual(await ids({ order: [{ by: 'name', dir: 'asc' }] }), ['e', 'a', 'b', 'c'])
    assert.deepEqual(await ids({ order: [{ by: 'city', dir: 'desc' }] }), ['e', 'a', 'b', 'c'])
    assert.deepEqual(await ids({ order: [{ by: 'city', dir: 'asc' }] }), ['b', 'a', 'e', 'c'])
    assert.deepEqual(await ids({ order: [{ by: 'status', dir: 'asc' }] }), ['b', 'a', 'c', 'e'])
  })

  it('looks into another table: empty cells never match inTable and always match notInTable', async () => {
    const lookup = (op: string) =>
      where({ field: 'email', op, table: 'protected', column: 'email', caseInsensitive: true })
    assert.deepEqual(await ids(lookup('inTable')), ['e'])
    assert.deepEqual(await ids(lookup('notInTable')), ['a', 'b', 'c'])
    assert.deepEqual(await ids(where({ field: 'email', op: 'inTable', table: 'protected', column: 'email' })), [])
  })

  it('reads relative time from the anchor, in the team\'s zone', async () => {
    const relative = (field: string, op: string, rest: Record<string, unknown>) => ids(where({ field, op, ...rest }))
    assert.deepEqual(await relative('visited', 'inLast', { amount: 1, unit: 'day' }), ['a'])
    assert.deepEqual(await relative('visited', 'inCurrent', { unit: 'week' }), ['a'])
    assert.deepEqual(await relative('visited', 'inPrevious', { unit: 'week' }), ['b'])
    assert.deepEqual(await relative('opened', 'inCurrent', { unit: 'month' }), ['a'])
    assert.deepEqual(await relative('opened', 'inPrevious', { unit: 'month' }), ['b'])
    assert.deepEqual(await relative('opened', 'inLast', { amount: 3, unit: 'week' }), ['a'])
  })

  it('aggregates with per-metric filters, exact decimals, having and truncation', async () => {
    const aggregate = async (extra: Record<string, unknown>) => await read((session) => runQuery(session, {
      version: '0', mode: 'aggregate', from: 'venues', take: 10,
      dimensions: [{ kind: 'field', field: 'status' }],
      metrics: [{ id: 'n', op: 'count' }, { id: 'with_city', op: 'count', where: { kind: 'predicate', field: 'city',
        op: 'isNotNull' } }, { id: 'spend', op: 'sum', field: 'spend' }, { id: 'seats', op: 'avg', field: 'seats' }],
      ...extra,
    }, venues, context)) as TableAggregateResult
    const all = await aggregate({})
    assert.deepEqual(all.groups, [
      { status: 'closed', n: 1, with_city: 1, spend: '0.10', seats: '3' },
      { status: 'open', n: 3, with_city: 2, spend: '13.75', seats: '8.5' },
    ])
    assert.equal(all.total, 2)
    assert.equal(all.truncated, false)
    const having = await aggregate({ having: { kind: 'predicate', metric: 'n', op: 'gt', value: 1 } })
    assert.deepEqual(having.groups.map((group) => group.status), ['open'])
    const top = await aggregate({ take: 1, order: [{ by: 'n', dir: 'desc' }] })
    assert.deepEqual([top.groups.map((group) => group.status), top.total, top.truncated], [['open'], 2, true])
    const buckets = await read((session) => runQuery(session, { version: '0', mode: 'aggregate', from: 'venues',
      take: 10, dimensions: [{ kind: 'timeBucket', field: 'visited', grain: 'week', id: 'week' }],
      metrics: [{ id: 'n', op: 'count' }] }, venues, context)) as TableAggregateResult
    assert.deepEqual(buckets.groups, [{ week: '2026-11-09', n: 1 }, { week: '2026-11-16', n: 1 }, { week: null, n: 2 }])
  })

  it('pages by cursor while rows are inserted, never repeating or skipping a row', async () => {
    await db.write((client) => insertRows(client, items, Array.from({ length: 25 }, (_, index) =>
      ({ id: `i${index + 1}`, values: { rank: (index + 1) * 10, label: `item ${index + 1}` } }))))
    const query = { take: 10, order: [{ by: 'rank', dir: 'asc' }], select: ['rank'] }
    const first = await records(query, items)
    assert.deepEqual(first.rows.map((row) => row.values.rank), [10, 20, 30, 40, 50, 60, 70, 80, 90, 100])
    assert.ok(first.cursor)
    await db.write((client) => insertRows(client, items, [{ id: 'before', values: { rank: 5 } },
      { id: 'between', values: { rank: 105 } }, { id: 'last', values: { rank: 255 } }]))
    const second = await records({ ...query, cursor: first.cursor }, items)
    assert.deepEqual(second.rows.map((row) => row.values.rank), [105, 110, 120, 130, 140, 150, 160, 170, 180, 190])
    assert.equal(second.total, 28)
    assert.equal(second.anchor, first.anchor)
    const third = await records({ ...query, cursor: second.cursor }, items)
    assert.deepEqual(third.rows.map((row) => row.values.rank), [200, 210, 220, 230, 240, 250, 255])
    assert.equal(third.cursor, undefined)

    const byCreation = await records({ take: 20 }, items)
    const rest = await records({ take: 20, cursor: byCreation.cursor }, items)
    assert.deepEqual([...byCreation.rows, ...rest.rows].map((row) => row.id).length, 28)
    assert.equal(new Set([...byCreation.rows, ...rest.rows].map((row) => row.id)).size, 28)
  })

  it('refuses a changed cursor or one from another query, never restarting at page one', async () => {
    const query = { take: 2, order: [{ by: 'rank', dir: 'asc' }] }
    const page = await records(query, items)
    const cursor = page.cursor!
    const changed = `${cursor.slice(0, 5)}${cursor[5] === 'A' ? 'B' : 'A'}${cursor.slice(6)}`
    const invalid = (error: unknown) => isTeamDataRefusal(error, 'invalid_cursor')
    await assert.rejects(records({ ...query, cursor: changed }, items), invalid)
    await assert.rejects(records({ ...query, take: 3, cursor }, items), invalid)
    await assert.rejects(records({ take: 2, order: [{ by: 'rank', dir: 'desc' }], cursor }, items), invalid)
    await assert.rejects(records({ ...query, cursor: 'not-a-cursor' }, items), invalid)
  })

  it('lets no hostile string change the statement or the result\'s shape', async () => {
    const hostile = '\'); DROP TABLE td.tables; -- "x" %_\\'
    const shape = await records({ search: hostile, ...where({ field: 'name', op: 'contains', value: hostile }) })
    assert.deepEqual(shape.rows, [])
    assert.deepEqual(shape.columns.map((column) => column.key), venues.columns.map((column) => column.key))
    const values = await records(where({ field: 'city', op: 'in', values: [hostile, 'Brno'] }))
    assert.deepEqual(values.rows.map((row) => row.id), ['a'])
    for (const query of [where({ field: 'name"; DROP TABLE td.tables; --', op: 'isNull' }),
      where({ field: 'email', op: 'inTable', table: 'protected; DROP TABLE td.tables', column: 'email' }),
      { from: 'venues"; DROP TABLE td.tables; --' }]) {
      await assert.rejects(records(query), (error: unknown) => error instanceof TableQueryRefusedError
        && error.refusals.every((refusal) => refusal.code === 'invalid_document' || refusal.code === 'unknown_table'))
    }
    const tables = await read(async ({ client }) =>
      (await client.query('SELECT count(*)::int AS n FROM td.tables')).rows)
    assert.deepEqual(tables, [{ n: 3 }])
  })
})
