import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import {
  TableBinResponseSchema, TableDetailResponseSchema, TableListResponseSchema, TableTypeChangePreviewSchema,
  type TableDetailResponse,
} from '@nessie/schemas'

import { databaseTest, tablesWorld, type TablesWorld } from './tables-routes-fixture.js'

// `/api/v1/tables` for tables and columns, against real Postgres: a list never
// makes a database and the first table does; who sees a project's table; the
// bin and its emptying; another team's table is not found.
// docs/plans/2026-11-17-team-databases/access-and-agents.md → "API"

const dbTest = databaseTest ? test : test.skip
const ROOT = '/api/v1/tables'

const detail = (w: TablesWorld, response: Awaited<ReturnType<TablesWorld['get']>>): TableDetailResponse => {
  assert.equal(response.statusCode, 200, response.body)
  return TableDetailResponseSchema.parse(w.data(response))
}

const create = async (w: TablesWorld, body: object): Promise<TableDetailResponse> =>
  detail(w, await w.send('POST', ROOT, body))

dbTest('a list on a team with no database creates none; the first table creates it', async (t) => {
  const w = await tablesWorld(t)
  const empty = TableListResponseSchema.parse(w.data(await w.get(ROOT)))
  assert.equal(empty.database, 'none')
  assert.deepEqual(empty.tables, [])
  assert.equal(await w.prisma.teamDatabase.count({ where: { teamId: w.teamA.id } }), 0, 'listing made nothing')
  assert.equal(TableBinResponseSchema.parse(w.data(await w.get(`${ROOT}/bin`))).deletedTables.length, 0)
  assert.equal(await w.prisma.teamDatabase.count({ where: { teamId: w.teamA.id } }), 0, 'nor did the bin')

  const venues = await create(w, { name: 'Venues', description: 'One row per venue.', columns: [
    { name: 'City', kind: 'text' }, { name: 'Seats', kind: 'integer' }] })
  assert.equal(venues.table.key, 'venues')
  assert.deepEqual(venues.columns.map((column) => column.key), ['city', 'seats'])
  assert.deepEqual(venues.access, { canEdit: true, canWidenToTeam: false })
  assert.equal(venues.table.updatedByDisplay.kind, 'user')
  assert.equal(venues.table.updatedByDisplay.id, w.member.id)
  assert.equal(venues.table.project, null)
  const listed = TableListResponseSchema.parse(w.data(await w.get(ROOT)))
  assert.equal(listed.database, 'ready')
  assert.deepEqual(listed.tables.map((table) => table.id), [venues.table.id])
  assert.deepEqual(w.published.map((entry) => entry.event), ['table.changed'])
})

dbTest('rename, columns, reorder, remove and restore each answer the table', async (t) => {
  const w = await tablesWorld(t)
  const created = await create(w, { name: 'Venues', columns: [{ name: 'City', kind: 'text' }] })
  const id = created.table.id
  const renamed = detail(w, await w.send('PATCH', `${ROOT}/${id}`, { name: 'Pubs', description: 'Pubs we know.' }))
  assert.equal(renamed.table.name, 'Pubs')
  const added = detail(w, await w.send('POST', `${ROOT}/${id}/columns`, { name: 'Seats', kind: 'integer' }))
  const seats = added.columns.find((column) => column.key === 'seats')!
  const city = added.columns.find((column) => column.key === 'city')!
  const changed = detail(w, await w.send('PATCH', `${ROOT}/${id}/columns/${seats.id}`, { name: 'Capacity' }))
  assert.equal(changed.columns.find((column) => column.id === seats.id)?.name, 'Capacity')
  const ordered = detail(w, await w.send('POST', `${ROOT}/${id}/columns/order`, { columnIds: [seats.id, city.id] }))
  assert.deepEqual(ordered.columns.map((column) => column.id), [seats.id, city.id])
  const removed = detail(w, await w.send('DELETE', `${ROOT}/${id}/columns/${seats.id}`))
  assert.deepEqual(removed.columns.map((column) => column.id), [city.id])
  const restored = detail(w, await w.send('POST', `${ROOT}/${id}/columns/${seats.id}/restore`))
  assert.equal(restored.columns.length, 2)
  assert.equal(w.published.length, 7, 'every change announced once')
  assert.ok(w.published.every((entry) => entry.event === 'table.changed'
    && (entry.data as { tableId: string }).tableId === id))

  const unknownColumn = await w.send('PATCH', `${ROOT}/${id}/columns/${randomUUID()}`, { name: 'X' })
  assert.equal(unknownColumn.statusCode, 404)
  assert.equal(w.errorCode(unknownColumn), 'not_available')
  const badBody = await w.send('POST', `${ROOT}/${id}/columns`, { name: 'Bad', kind: 'colour' })
  assert.equal(badBody.statusCode, 400)
  assert.equal(w.errorCode(badBody), 'invalid_document')
  const reserved = await w.send('POST', `${ROOT}/${id}/columns`, { name: 'Id', key: 'id', kind: 'text' })
  assert.equal(reserved.statusCode, 400)
})

dbTest('the type preview says what a change would empty, and changes nothing', async (t) => {
  const w = await tablesWorld(t)
  const table = await create(w, { name: 'Stock', columns: [{ name: 'Count', kind: 'text' }] })
  const column = table.columns.find((candidate) => candidate.key === 'count')!
  await w.send('POST', `${ROOT}/${table.table.id}/rows`, { table: 'stock', mode: 'insert', rows: [
    { id: 'a', values: { count: '12' } }, { id: 'b', values: { count: 'a dozen' } },
    { id: 'c', values: { count: '3' } }] })
  const path = `${ROOT}/${table.table.id}/columns/${column.id}/type-preview`
  const asked = await w.app.inject({ method: 'POST', url: path, payload: { kind: 'integer' } })
  assert.equal(asked.statusCode, 200, asked.body)
  const preview = TableTypeChangePreviewSchema.parse(w.data(asked))
  assert.equal(preview.toKind, 'integer')
  assert.equal(preview.unconvertible, 1)
  assert.deepEqual(preview.examples, ['a dozen'])
  assert.deepEqual(preview.rowIds, ['b'])
  const after = detail(w, await w.get(`${ROOT}/${table.table.id}`))
  assert.equal(after.columns.find((candidate) => candidate.id === column.id)?.kind, 'text', 'nothing changed')
  const unknown = await w.app.inject({ method: 'POST', url: `${ROOT}/${table.table.id}/columns/${randomUUID()}`
    + '/type-preview', payload: { kind: 'integer' } })
  assert.equal(w.errorCode(unknown), 'not_available')
  const wrong = await w.app.inject({ method: 'POST', url: path, payload: { kind: 'colour' } })
  assert.equal(w.errorCode(wrong), 'invalid_document')
})

dbTest('a limit refusal is 422 and a missing table is not_available', async (t) => {
  const w = await tablesWorld(t, { limits: { maxTables: 1 } })
  await create(w, { name: 'Only' })
  const second = await w.send('POST', ROOT, { name: 'Second' })
  assert.equal(second.statusCode, 422)
  assert.equal(w.errorCode(second), 'limit_tables')
  assert.equal((second.json() as { error: { details: { refusals: unknown[] } } }).error.details.refusals.length, 1)
  const missing = await w.get(`${ROOT}/${randomUUID()}`)
  assert.equal(missing.statusCode, 404)
  assert.equal(w.errorCode(missing), 'not_available')
  assert.equal((await w.get(`${ROOT}/not-an-id`)).statusCode, 404)
})

dbTest('another team’s table id is not found: the selected team picks the database', async (t) => {
  const w = await tablesWorld(t)
  const venues = await create(w, { name: 'Venues' })
  w.as(w.outsider, w.teamB.id)
  assert.equal((await w.get(`${ROOT}/${venues.table.id}`)).statusCode, 404)
  assert.equal(w.errorCode(await w.send('DELETE', `${ROOT}/${venues.table.id}`)), 'not_available')
  const theirs = TableListResponseSchema.parse(w.data(await w.get(ROOT)))
  assert.equal(theirs.database, 'none')
  assert.deepEqual(theirs.tables, [])
})

dbTest('a protected project’s table is its members’; a public project’s is every team member’s', async (t) => {
  const w = await tablesWorld(t)
  w.as(w.projectMember)
  const bids = await create(w, { name: 'Bids', projectId: w.protectedProject.id })
  assert.equal(bids.table.project?.name, 'Bids')
  assert.equal(bids.access.canWidenToTeam, true, 'a member of the project may make it the team’s')
  const open = await create(w, { name: 'Open list', projectId: w.publicProject.id })

  w.as(w.member)
  const seen = TableListResponseSchema.parse(w.data(await w.get(ROOT))).tables.map((table) => table.id)
  assert.deepEqual(seen, [open.table.id], 'the protected project’s table is absent from the list')
  assert.equal((await w.get(`${ROOT}/${bids.table.id}`)).statusCode, 404)
  assert.equal(w.errorCode(await w.send('POST', `${ROOT}/${bids.table.id}/rows`,
    { table: 'bids', mode: 'insert', rows: [{ values: {} }] })), 'not_available')
  const publicDetail = detail(w, await w.get(`${ROOT}/${open.table.id}`))
  assert.equal(publicDetail.access.canEdit, true)
  assert.equal(publicDetail.access.canWidenToTeam, false, 'reading a public project is not modifying it')
  const widen = await w.send('PATCH', `${ROOT}/${open.table.id}`, { projectId: null })
  assert.equal(widen.statusCode, 400)
  assert.equal(w.errorCode(widen), 'widen_needs_person')

  w.as(w.admin, w.teamA.id, ['admin'])
  const adminDetail = detail(w, await w.get(`${ROOT}/${bids.table.id}`))
  assert.equal(adminDetail.access.canWidenToTeam, true, 'an organisation admin reads and changes any project')

  w.as(w.projectMember)
  const widened = detail(w, await w.send('PATCH', `${ROOT}/${bids.table.id}`, { projectId: null }))
  assert.equal(widened.table.project, null)
  w.as(w.member)
  assert.equal((await w.get(`${ROOT}/${bids.table.id}`)).statusCode, 200, 'now the whole team’s')
})

dbTest('delete to the bin and back; only an owner or admin empties it', async (t) => {
  const w = await tablesWorld(t)
  const venues = await create(w, { name: 'Venues' })
  const deleted = detail(w, await w.send('DELETE', `${ROOT}/${venues.table.id}`))
  assert.ok(deleted.table.deletedAt)
  assert.equal(deleted.table.deletedByDisplay?.id, w.member.id)
  assert.deepEqual(TableListResponseSchema.parse(w.data(await w.get(ROOT))).tables, [])
  const bin = TableBinResponseSchema.parse(w.data(await w.get(`${ROOT}/bin`)))
  assert.deepEqual(bin.deletedTables.map((table) => table.id), [venues.table.id])
  const read = detail(w, await w.get(`${ROOT}/${venues.table.id}`))
  assert.ok(read.table.deletedAt, 'a deleted table is read where it stands, for This table was deleted and Restore')
  const back = detail(w, await w.send('POST', `${ROOT}/${venues.table.id}/restore`))
  assert.equal(back.table.deletedAt, null)

  await w.send('DELETE', `${ROOT}/${venues.table.id}`)
  const refused = await w.send('POST', `${ROOT}/bin/empty`)
  assert.equal(refused.statusCode, 403, 'a member may not empty the bin')
  w.as(w.admin, w.teamA.id, ['admin'])
  const emptied = await w.send('POST', `${ROOT}/bin/empty`)
  assert.equal(emptied.statusCode, 200, emptied.body)
  assert.equal(w.data<{ tables: number }>(emptied).tables, 1)
  assert.deepEqual(TableBinResponseSchema.parse(w.data(await w.get(`${ROOT}/bin`))).deletedTables, [])
  assert.equal((await w.send('POST', `${ROOT}/${venues.table.id}/restore`)).statusCode, 404, 'gone for good')
  assert.equal(w.errorCode(await w.get(`${ROOT}/${venues.table.id}`)), 'not_available', 'and no longer read')
})

dbTest('with Tables off every route answers not_available and nothing is created', async (t) => {
  const w = await tablesWorld(t, { enabled: false })
  const list = await w.get(ROOT)
  assert.equal(list.statusCode, 404)
  assert.equal(w.errorCode(list), 'not_available')
  assert.equal(w.errorCode(await w.send('POST', ROOT, { name: 'Venues' })), 'not_available')
  assert.equal(await w.prisma.teamDatabase.count({ where: { teamId: w.teamA.id } }), 0)
})
