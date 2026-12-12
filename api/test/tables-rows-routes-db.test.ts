import assert from 'node:assert/strict'
import test from 'node:test'

import {
  TableDetailResponseSchema, TableHistoryResponseSchema, TableQueryDraftResponseSchema, TableQueryResultSchema,
  TableViewSchema, TableWriteRowsResultSchema,
} from '@nessie/schemas'

import { databaseTest, tablesWorld, type TablesWorld } from './tables-routes-fixture.js'

// `/api/v1/tables/:tableId` rows, queries, the draft, views and history against
// real Postgres. A write publishes `table.changed` with no content; a query
// reads only through the validator; a view served after its column was
// removed says what it dropped. docs/plans/2026-11-17-team-databases/access-and-agents.md → "API"

const dbTest = databaseTest ? test : test.skip
const ROOT = '/api/v1/tables'

const venues = async (w: TablesWorld) => {
  const response = await w.send('POST', ROOT, { name: 'Venues', columns: [
    { name: 'City', kind: 'text' }, { name: 'Seats', kind: 'integer' }] })
  assert.equal(response.statusCode, 200, response.body)
  return TableDetailResponseSchema.parse(w.data(response))
}

dbTest('a write publishes table.changed on the team scope with no content', async (t) => {
  const w = await tablesWorld(t)
  const table = await venues(w)
  w.published.length = 0
  const written = await w.send('POST', `${ROOT}/${table.table.id}/rows`, { table: 'venues', mode: 'insert',
    rows: [{ id: 'crown', values: { city: 'Brno', seats: 80 } }, { id: 'bell', values: { city: 'brno', seats: 40 } },
      { id: 'mill', values: { city: 'Praha', seats: 'many' } }] })
  assert.equal(written.statusCode, 200, written.body)
  const result = TableWriteRowsResultSchema.parse(w.data(written))
  assert.equal(result.accepted, 2)
  assert.equal(result.refused, 1)
  assert.equal(w.published.length, 1)
  const [event] = w.published
  assert.equal(event!.event, 'table.changed')
  assert.deepEqual(event!.data, { tableId: table.table.id, seq: result.seq })
  assert.deepEqual(event!.scopes, [{ kind: 'team', organizationId: w.organization.id, teamId: w.teamA.id }])

  const nothing = await w.send('POST', `${ROOT}/${table.table.id}/rows`, { table: 'venues', mode: 'delete',
    ids: ['nope'] })
  assert.equal(TableWriteRowsResultSchema.parse(w.data(nothing)).seq, null)
  assert.equal(w.published.length, 1, 'a write that changed nothing announces nothing')

  const filtered = await w.send('POST', `${ROOT}/${table.table.id}/rows`, { table: 'venues', mode: 'deleteWhere',
    where: { kind: 'predicate', field: 'city', op: 'eq', value: 'BRNO', caseInsensitive: true }, expectedCount: 3 })
  assert.equal(filtered.statusCode, 400)
  assert.equal(w.errorCode(filtered), 'count_mismatch')
  const unknown = await w.send('POST', `${ROOT}/${table.table.id}/rows`, { table: 'venues', mode: 'deleteWhere',
    where: { kind: 'predicate', field: 'town', op: 'isNull' }, expectedCount: 0 })
  assert.equal(w.errorCode(unknown), 'unknown_field')
  assert.equal((unknown.json() as { error: { field: string } }).error.field, '/where/field')
})

dbTest('a refused version names who changed the row first, and a filter write carries the search', async (t) => {
  const w = await tablesWorld(t)
  const table = await venues(w)
  const path = `${ROOT}/${table.table.id}/rows`
  await w.send('POST', path, { table: 'venues', mode: 'insert', rows: [{ id: 'crown', values: { city: 'Brno' } },
    { id: 'bell', values: { city: 'Praha' } }] })
  w.as(w.admin)
  await w.send('POST', path, { table: 'venues', mode: 'update', rows: [{ id: 'crown', values: { seats: 9 },
    ifVersion: 1 }] })
  w.as(w.member)
  const stale = await w.send('POST', path, { table: 'venues', mode: 'update', rows: [{ id: 'crown',
    values: { seats: 3 }, ifVersion: 1 }] })
  assert.equal(stale.statusCode, 200, stale.body)
  const outcome = TableWriteRowsResultSchema.parse(w.data(stale)).outcomes[0]!
  assert.equal(outcome.error?.code, 'version_conflict')
  assert.equal(outcome.currentBy?.kind, 'user')
  assert.equal(outcome.currentBy?.id, w.admin.id)

  const counted = await w.send('POST', path, { table: 'venues', mode: 'deleteWhere',
    where: { kind: 'predicate', field: 'id', op: 'isNotNull' }, search: 'BRNO', expectedCount: 2 })
  assert.equal(w.errorCode(counted), 'count_mismatch', 'the search narrows what the filter matches')
  const removed = await w.send('POST', path, { table: 'venues', mode: 'deleteWhere',
    where: { kind: 'predicate', field: 'id', op: 'isNotNull' }, search: 'BRNO', expectedCount: 1 })
  assert.equal(TableWriteRowsResultSchema.parse(w.data(removed)).accepted, 1)
})

dbTest('a mutation needs a permitted browser origin', async (t) => {
  const w = await tablesWorld(t)
  const table = await venues(w)
  const response = await w.app.inject({ method: 'POST', url: `${ROOT}/${table.table.id}/rows`,
    headers: { origin: 'https://elsewhere.example' }, payload: { table: 'venues', mode: 'insert',
      rows: [{ values: { city: 'Brno' } }] } })
  assert.equal(response.statusCode, 403)
})

dbTest('a query reads through the validator, pages by cursor and aggregates', async (t) => {
  const w = await tablesWorld(t)
  const table = await venues(w)
  await w.send('POST', `${ROOT}/${table.table.id}/rows`, { table: 'venues', mode: 'insert', rows: [
    { id: 'a', values: { city: 'Brno', seats: 80 } }, { id: 'b', values: { city: 'brno', seats: 40 } },
    { id: 'c', values: { city: 'Praha', seats: 10 } }] })
  const page = await w.send('POST', `${ROOT}/${table.table.id}/query`, { version: '0', mode: 'records',
    from: 'venues', where: { kind: 'predicate', field: 'city', op: 'eq', value: 'BRNO', caseInsensitive: true },
    order: [{ by: 'seats', dir: 'desc' }], take: 1 })
  assert.equal(page.statusCode, 200, page.body)
  const first = TableQueryResultSchema.parse(w.data(page))
  assert.equal(first.mode, 'records')
  if (first.mode !== 'records') return
  assert.equal(first.total, 2)
  assert.deepEqual(first.rows.map((row) => row.id), ['a'])
  assert.ok(first.cursor)
  const next = TableQueryResultSchema.parse(w.data(await w.send('POST', `${ROOT}/${table.table.id}/query`, {
    version: '0', mode: 'records', from: 'venues', order: [{ by: 'seats', dir: 'desc' }], take: 1,
    where: { kind: 'predicate', field: 'city', op: 'eq', value: 'BRNO', caseInsensitive: true },
    cursor: first.cursor })))
  assert.deepEqual(next.mode === 'records' ? next.rows.map((row) => row.id) : [], ['b'])
  const summary = TableQueryResultSchema.parse(w.data(await w.send('POST', `${ROOT}/${table.table.id}/query`, {
    version: '0', mode: 'aggregate', from: 'venues', dimensions: [], take: 1,
    metrics: [{ id: 'seats', op: 'sum', field: 'seats' }] })))
  assert.equal(Number(summary.mode === 'aggregate' ? summary.groups[0]?.seats : null), 130)

  const refused = await w.send('POST', `${ROOT}/${table.table.id}/query`, { version: '0', mode: 'records',
    from: 'venues', where: { kind: 'predicate', field: 'town', op: 'isNull' }, take: 10 })
  assert.equal(refused.statusCode, 400)
  assert.equal(w.errorCode(refused), 'unknown_field')
  const tooMany = await w.send('POST', `${ROOT}/${table.table.id}/query`, { version: '0', mode: 'records',
    from: 'venues', take: 1_001 })
  assert.equal(tooMany.statusCode, 400, 'a person reads at most 1,000 rows a page')
})

dbTest('a draft turns words into a query on this table and runs nothing', async (t) => {
  const asked: string[] = []
  const w = await tablesWorld(t, { chatJson: (async (messages: Array<{ content: string }>) => {
    asked.push(messages.map((message) => message.content).join('\n'))
    return { query: { version: '0', mode: 'records', from: 'venues', take: 200,
      where: { kind: 'predicate', field: 'city', op: 'eq', value: 'brno', caseInsensitive: true } } }
  }) as never })
  const table = await venues(w)
  await w.send('POST', `${ROOT}/${table.table.id}/rows`, { table: 'venues', mode: 'insert',
    rows: [{ values: { city: 'Secret row value' } }] })
  const drafted = await w.send('POST', `${ROOT}/${table.table.id}/query-draft`, { text: 'hospody v Brně' })
  assert.equal(drafted.statusCode, 200, drafted.body)
  assert.equal(TableQueryDraftResponseSchema.parse(w.data(drafted)).state, 'drafted')
  assert.equal(asked.length, 1)
  assert.ok(asked[0]!.includes('[nessie.tables_query_draft.v1]'))
  assert.ok(asked[0]!.includes('hospody v Brně'))
  assert.ok(!asked[0]!.includes('Secret row value'), 'the model is given no rows')
})

dbTest('views are saved, changed, listed with what they dropped, and deleted', async (t) => {
  const w = await tablesWorld(t)
  const table = await venues(w)
  const seats = table.columns.find((column) => column.key === 'seats')!
  const saved = await w.send('POST', `${ROOT}/${table.table.id}/views`, { name: 'Big rooms', query: {
    version: '0', mode: 'records', from: 'venues', select: ['city', 'seats'], take: 200,
    where: { kind: 'predicate', field: 'seats', op: 'gte', value: 50 } } })
  assert.equal(saved.statusCode, 200, saved.body)
  const view = TableViewSchema.parse(w.data(saved))
  assert.deepEqual(view.dropped, [])
  const renamed = TableViewSchema.parse(w.data(await w.send('PATCH', `${ROOT}/${table.table.id}/views/${view.id}`,
    { name: 'Large rooms' })))
  assert.equal(renamed.name, 'Large rooms')
  assert.equal(renamed.query.mode === 'records' ? renamed.query.where?.kind : null, 'predicate', 'the query is kept')

  await w.send('DELETE', `${ROOT}/${table.table.id}/columns/${seats.id}`)
  const listed = (w.data<unknown[]>(await w.get(`${ROOT}/${table.table.id}/views`))).map((entry) =>
    TableViewSchema.parse(entry))
  assert.equal(listed.length, 1)
  assert.ok((listed[0]!.dropped ?? []).length > 0, 'the removed column’s parts are named')
  const inDetail = TableDetailResponseSchema.parse(w.data(await w.get(`${ROOT}/${table.table.id}`)))
  assert.ok((inDetail.views[0]?.dropped ?? []).length > 0)

  const deleted = await w.send('DELETE', `${ROOT}/${table.table.id}/views/${view.id}`)
  assert.equal(deleted.statusCode, 200)
  assert.equal((await w.send('DELETE', `${ROOT}/${table.table.id}/views/${view.id}`)).statusCode, 404)
  assert.equal((await w.send('PATCH', `${ROOT}/${table.table.id}/views/${view.id}`, { name: 'x' })).statusCode, 404)
})

dbTest('history is newest first, names who did it, and pages by cursor', async (t) => {
  const w = await tablesWorld(t)
  const table = await venues(w)
  for (const city of ['Brno', 'Praha', 'Ostrava']) {
    await w.send('POST', `${ROOT}/${table.table.id}/rows`, { table: 'venues', mode: 'insert',
      rows: [{ values: { city } }] })
  }
  const first = TableHistoryResponseSchema.parse(w.data(await w.get(`${ROOT}/${table.table.id}/history?limit=2`)))
  assert.deepEqual(first.entries.map((entry) => entry.kind), ['rows.insert', 'rows.insert'])
  assert.equal(first.entries[0]!.actor.id, w.member.id)
  assert.equal(first.entries[0]!.actor.kind, 'user')
  assert.ok(first.cursor)
  const rest = TableHistoryResponseSchema.parse(w.data(await w.get(
    `${ROOT}/${table.table.id}/history?limit=2&cursor=${first.cursor}`)))
  assert.deepEqual(rest.entries.map((entry) => entry.kind), ['rows.insert', 'table.create'])
  assert.equal((await w.get(`${ROOT}/${table.table.id}/history?cursor=abc`)).statusCode, 400)
})
