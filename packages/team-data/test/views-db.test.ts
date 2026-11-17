import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'

import {
  deleteTableView,
  isTeamDataRefusal,
  listTableViews,
  saveTableView,
  TableQueryRefusedError,
  type TableActor,
  type TableCatalog,
  type TeamDbSession,
} from '../src/index.js'
import { protectedCatalog, venuesCatalog } from './support/query-catalog.js'
import { createPhysicalTable, databaseUrl, openTeamDb, type TeamDbFixture } from './support/team-db.js'

// Saved views against a real team database: stored with columns by id, so a
// rename keeps them; a removed column is dropped from what is served and
// named; replace, delete and another table's view.

const dbDescribe = databaseUrl ? describe : describe.skip
const venues = venuesCatalog()
const protectedList = protectedCatalog()
const actor: TableActor = { kind: 'user', userId: 'u1' }
const now = new Date('2026-11-17T09:30:00Z')

const renamed = (catalog: TableCatalog, from: string, to: string): TableCatalog => ({
  ...catalog, columns: catalog.columns.map((column) => (column.key === from ? { ...column, key: to } : column)),
})
const without = (catalog: TableCatalog, key: string): TableCatalog => ({
  ...catalog, columns: catalog.columns.filter((column) => column.key !== key),
})
const idOf = (key: string) => venues.columns.find((column) => column.key === key)!.id

dbDescribe('saved views', () => {
  let db: TeamDbFixture
  const session = <T>(mode: 'read' | 'write', fn: (session: TeamDbSession) => Promise<T>) =>
    db.connections.withTeamDatabase(db.teamId, mode, fn)
  const list = (catalog: TableCatalog, others: TableCatalog[] = [protectedList]) =>
    session('read', (s) => listTableViews(s, catalog, others))

  before(async () => {
    db = await openTeamDb()
    await db.write(async (client) => {
      await createPhysicalTable(client, venues)
      await createPhysicalTable(client, protectedList)
    })
  })
  after(async () => db?.close())

  it('keeps a view through a rename and drops, and names, what a removed column took with it', async () => {
    const saved = await session('write', (s) => saveTableView(s, venues, [protectedList], {
      name: 'Brno, not protected',
      query: { version: '0', mode: 'records', from: 'venues', take: 200, select: ['name', 'city', 'id'],
        where: { kind: 'and', items: [
          { kind: 'predicate', field: 'city', op: 'eq', value: 'brno', caseInsensitive: true },
          { kind: 'predicate', field: 'email', op: 'notInTable', table: 'protected', column: 'email' }] },
        order: [{ by: 'city', dir: 'asc' }], cursor: 'ignored.cursor' },
      layout: { hiddenColumns: ['email'], widths: { city: 180 }, footer: { seats: 'sum' } },
    }, actor, now))
    assert.equal(saved.view.position, 1)
    assert.equal(saved.view.createdBy, 'user:u1')
    assert.equal('cursor' in saved.view.query, false)
    assert.deepEqual(saved.dropped, [])

    const stored = await session('read', async ({ client }) =>
      (await client.query('SELECT query, layout FROM td.views WHERE id = $1', [saved.view.id])).rows[0])
    assert.equal(stored.query.where.items[0].field, `#${idOf('city')}`)
    assert.equal(stored.query.where.items[1].table, `#${protectedList.table.id}`)
    assert.deepEqual(stored.layout.widths, { [`#${idOf('city')}`]: 180 })

    const [afterRename] = await list(renamed(venues, 'city', 'town'))
    assert.deepEqual(afterRename?.view.query.mode === 'records' && afterRename.view.query.select, ['name', 'town', 'id'])
    assert.deepEqual(afterRename?.view.layout.widths, { town: 180 })
    assert.deepEqual(afterRename?.dropped, [])

    const [afterRemoval] = await list(without(venues, 'city'))
    const query = afterRemoval!.view.query
    assert.deepEqual(query.mode === 'records' && [query.select, query.order, query.where], [['name', 'id'], undefined,
      { kind: 'and', items: [{ kind: 'predicate', field: 'email', op: 'notInTable', table: 'protected',
        column: 'email' }] }])
    assert.deepEqual(afterRemoval!.dropped.map((part) => part.path).sort(),
      ['/order/0/by', '/select/1', '/where/items/0/field'])
    assert.deepEqual(afterRemoval!.view.layout.widths, {})

    const [unreadable] = await list(venues, [])
    assert.deepEqual(unreadable!.dropped, [{ path: '/where/items/1/table', ref: `#${protectedList.table.id}` }])
  })

  it('keeps an aggregate countable when its only metric lost its column', async () => {
    const saved = await session('write', (s) => saveTableView(s, venues, [], {
      name: 'Spend by city', query: { version: '0', mode: 'aggregate', from: 'venues', take: 50,
        dimensions: [{ kind: 'field', field: 'city' }], metrics: [{ id: 'spend', op: 'sum', field: 'spend' }],
        having: { kind: 'predicate', metric: 'spend', op: 'gt', value: 0 }, order: [{ by: 'spend', dir: 'desc' }] },
    }, actor, now))
    assert.equal(saved.view.position, 2)
    const served = (await list(without(venues, 'spend'))).find((item) => item.view.id === saved.view.id)!
    assert.deepEqual(served.view.query.mode === 'aggregate' && [served.view.query.dimensions, served.view.query.metrics,
      served.view.query.having, served.view.query.order], [[{ kind: 'field', field: 'city', id: 'city' }],
      [{ id: 'count', op: 'count' }], undefined, undefined])
    assert.deepEqual(served.dropped.map((part) => part.path), ['/metrics/0/field'])
  })

  it('replaces and deletes a view of this table only, and refuses an invalid query at its pointer', async () => {
    const [first] = await list(venues)
    const replaced = await session('write', (s) => saveTableView(s, venues, [], { id: first!.view.id, name: 'Renamed',
      query: { version: '0', mode: 'records', from: 'venues', take: 10 } }, actor, now))
    assert.deepEqual([replaced.view.id, replaced.view.name, replaced.view.position], [first!.view.id, 'Renamed', 1])
    const notAvailable = (error: unknown) => isTeamDataRefusal(error, 'not_available')
    await assert.rejects(session('write', (s) => saveTableView(s, protectedList, [], { id: first!.view.id, name: 'x',
      query: { version: '0', mode: 'records', from: 'protected', take: 10 } }, actor, now)), notAvailable)
    await assert.rejects(session('write', (s) => saveTableView(s, venues, [], { name: 'Bad',
      query: { version: '0', mode: 'records', from: 'venues', take: 10, select: ['nope'] } }, actor, now)),
    (error: unknown) => error instanceof TableQueryRefusedError && error.refusals[0]?.path === '/query/select/0')
    await assert.rejects(session('write', (s) => saveTableView(s, venues, [], { name: 'Bad layout',
      query: { version: '0', mode: 'records', from: 'venues', take: 10 }, layout: { hiddenColumns: ['nope'],
        widths: {}, footer: {} } }, actor, now)), (error: unknown) => isTeamDataRefusal(error, 'unknown_column'))
    await assert.rejects(session('write', (s) => deleteTableView(s, protectedList, first!.view.id)), notAvailable)
    await session('write', (s) => deleteTableView(s, venues, first!.view.id))
    await assert.rejects(session('write', (s) => deleteTableView(s, venues, first!.view.id)), notAvailable)
    await assert.rejects(session('write', (s) => deleteTableView(s, venues, 'not-a-uuid')), notAvailable)
    assert.deepEqual((await list(venues)).map((item) => item.view.name), ['Spend by city'])
  })
})
