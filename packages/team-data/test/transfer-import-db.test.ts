import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { dispatchTableImports } from '../src/transfer/dispatch.js'

import type { TableColumnDefinition, TableImportMappingEntry } from '@nessie/schemas'

import {
  createTable, deleteTable, emptyTableBin, startImport, getTable, isTeamDataRefusal, previewImport,
  readTableHistory, writeRows,
} from '../src/index.js'
import { csvSource, manyRows, memorySource } from './support/import-source.js'
import { cleanQueue, liveRows, progress, run, start } from './support/imports.js'
import { dbTest, tablesFixture } from './tables-fixture.js'

// Import against a real team database: preview creates nothing, start checks
// the file again, the job inserts through the row writer's checks, records
// what it skipped, resumes after it dies and never inserts a row twice.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "Import"

const newColumn = (source: number, heading: string, column: TableColumnDefinition): TableImportMappingEntry =>
  ({ source, heading, column })

dbTest('a preview on a team with no database creates none', async (t) => {
  const f = await tablesFixture(t)
  const proposal = await previewImport(f.deps, csvSource([['Name', 'Seats'], ['Hall', '120']]))
  assert.equal(proposal.rowCount, 1)
  assert.equal(await f.prisma.teamDatabase.count({ where: { teamId: f.team.id } }), 0)
})

dbTest('start refuses a column the file does not have, and a file past the row limit, with the count', async (t) => {
  const f = await tablesFixture(t, { maxRows: 3 })
  cleanQueue(t, f)
  const file = csvSource([['Name', 'Seats'], ['Hall', '120']])
  await assert.rejects(start(f, { source: file, name: 'Venues',
    mapping: [newColumn(1, 'Seat', { name: 'Seats', kind: 'integer' })] }), (error) =>
    isTeamDataRefusal(error, 'unknown_column') && error.refusal.path === '/mapping/0/heading'
      && error.refusal.alternatives?.join() === 'Name,Seats')
  await assert.rejects(start(f, { source: file, name: 'Venues',
    mapping: [newColumn(5, 'Name', { name: 'Name', kind: 'text' })] }), (error) => isTeamDataRefusal(error, 'unknown_column'))
  assert.equal(await f.prisma.teamDatabase.count({ where: { teamId: f.team.id } }), 0,
    'a refused start creates no database')
  const four = csvSource(manyRows(['Name'], 4, (n) => [`v${n}`]))
  await assert.rejects(start(f, { source: four, name: 'Venues', mapping: [newColumn(0, 'Name', { name: 'Name',
    kind: 'text' })] }), (error) => isTeamDataRefusal(error, 'import_too_many_rows') && error.refusal.count === 4)
  await createTable(f.deps, f.viewer, { name: 'Venues', columns: [{ name: 'Name', kind: 'text' }] })
  await writeRows(f.deps, f.viewer, { table: 'venues', mode: 'insert', rows: [{ values: { name: 'a' } },
    { values: { name: 'b' } }] })
  await assert.rejects(start(f, { source: csvSource(manyRows(['Name'], 2, (n) => [`v${n}`])), intoTable: 'venues',
    mapping: [{ source: 0, heading: 'Name', into: 'name' }] }), (error) =>
    isTeamDataRefusal(error, 'import_too_many_rows') && error.refusal.count === 2,
  'the rows already in the table count toward its limit')
  await assert.rejects(start(f, { source: file, intoTable: 'venues', mapping: [{ source: 1, heading: 'Seats',
    into: 'seats' }] }), (error) => isTeamDataRefusal(error, 'unknown_column') && error.refusal.alternatives?.[0] === 'name')
})

dbTest('the job inserts what passes, records each skipped row and why, and appends one history entry', async (t) => {
  const f = await tablesFixture(t)
  cleanQueue(t, f)
  const file = csvSource([
    ['Email', 'Name', 'Seats'],
    ['ada@example.com', 'Ada', '3'],
    ['bob@example.com', 'Bob', 'many'],
    ['ada@example.com', 'Ada again', '1'],
    ['cy@example.com', '', '2'],
    [null, null, null],
    ['di@example.com', 'Di', ''],
  ])
  const started = await start(f, { source: file, name: 'Guests', mapping: [
    newColumn(0, 'Email', { name: 'Email', kind: 'text', options: { format: 'email' }, unique: true }),
    newColumn(1, 'Name', { name: 'Name', kind: 'text', required: true }),
    newColumn(2, 'Seats', { name: 'Seats', kind: 'integer' }),
  ] })
  assert.equal(started.state, 'queued')
  assert.equal(started.rowsTotal, 5)
  assert.equal(await f.prisma.teamDatabase.count({ where: { teamId: f.team.id } }), 1, 'start created the database')
  const queued = await f.prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM queue_jobs
    WHERE topic IN ('team-data.import','team-data.import.authorized') AND payload->>'importId' = ${started.id}`
  assert.equal(queued[0]?.n, 1, 'start queued one job')
  const done = await run(f, started.id, file)
  assert.equal(done?.state, 'done')
  assert.deepEqual([done?.rowsDone, done?.rowsSkipped], [5, 3])
  assert.deepEqual(done?.skipped.map((row) => [row.row, row.column, row.value, row.reason]), [
    [3, 'seats', 'many', 'invalid_value'],
    [4, 'email', 'ada@example.com', 'duplicate_value'],
    [5, 'name', '', 'required_value'],
  ])
  const table = await getTable(f.deps, f.viewer, 'guests')
  assert.equal(table.table.rowCount, 2)
  const history = await readTableHistory(f.deps, f.viewer, 'guests')
  const imports = history.entries.filter((entry) => entry.kind === 'import')
  assert.equal(imports.length, 1)
  assert.equal(imports[0]!.rowCount, 2)
  assert.equal(imports[0]!.detail.importId, started.id)
  assert.deepEqual(await progress(f, started.id), done)
  const again = await run(f, started.id, file)
  assert.equal(again?.rowsDone, 5, 'a finished import is not run again')
  assert.equal((await liveRows(f, 'guests', 'email')).rows, 2)
})

dbTest('a job killed between batches resumes from rows_done and inserts each row once', async (t) => {
  const f = await tablesFixture(t)
  cleanQueue(t, f)
  const rows = manyRows(['Code', 'N'], 1_234, (n) => [`c${n}`, n])
  const mapping = [newColumn(0, 'Code', { name: 'Code', kind: 'text', unique: true }),
    newColumn(1, 'N', { name: 'N', kind: 'integer' })]
  const started = await start(f, { source: csvSource(rows), name: 'Codes', mapping })
  await assert.rejects(run(f, started.id, csvSource(rows, { failAfter: 800 })), /worker killed/)
  const halfway = await progress(f, started.id)
  assert.deepEqual([halfway.state, halfway.rowsDone], ['running', 500], 'the committed batch is recorded')
  assert.equal((await liveRows(f, 'codes', 'code')).rows, 500)
  const done = await run(f, started.id, csvSource(rows))
  assert.deepEqual([done?.state, done?.rowsDone, done?.rowsSkipped], ['done', 1_234, 0])
  const live = await liveRows(f, 'codes', 'code')
  assert.deepEqual([live.rows, live.uniques, live.rowCount], [1_234, 1_234, 1_234])

  const second = await start(f, { source: csvSource(rows), intoTable: 'codes',
    mapping: [{ source: 0, heading: 'Code', into: 'code' }, { source: 1, heading: 'N', into: 'n' }] })
  const runs = await Promise.all([run(f, second.id, csvSource(rows)), run(f, second.id, csvSource(rows))])
  assert.ok(runs.every((view) => view !== null))
  const final = await progress(f, second.id)
  assert.deepEqual([final.state, final.rowsDone, final.rowsSkipped], ['done', 1_234, 1_234],
    'two workers on one import: every row was read once, and each repeats a unique code')
  assert.equal((await liveRows(f, 'codes', 'code')).rows, 1_234)
})

dbTest('an import into an existing table matches columns by key and adds the ones marked new', async (t) => {
  const f = await tablesFixture(t)
  cleanQueue(t, f)
  await createTable(f.deps, f.viewer, { name: 'Venues', columns: [
    { name: 'Name', kind: 'text' }, { name: 'Seats', kind: 'integer' }] })
  await writeRows(f.deps, f.viewer, { table: 'venues', mode: 'insert', rows: [{ values: { name: 'Old', seats: 1 } }] })
  const file = memorySource({ Sheet1: [['Seats', 'Venue', 'City'], [120, 'Hall', 'Prague'], [80, 'Barn', 'Brno']] })
  const started = await start(f, { source: file, sheet: 'Sheet1', intoTable: 'venues', mapping: [
    { source: 0, heading: 'Seats', into: 'seats' }, { source: 1, heading: 'Venue', into: 'name' },
    newColumn(2, 'City', { name: 'City', kind: 'text' })] })
  assert.equal(started.source.sheet, 'Sheet1')
  const done = await run(f, started.id, file)
  assert.equal(done?.state, 'done')
  const table = await getTable(f.deps, f.viewer, 'venues')
  assert.deepEqual(table.columns.map((column) => column.key), ['name', 'seats', 'city'])
  assert.equal(table.table.rowCount, 3)
})

dbTest('an import whose table is deleted meanwhile fails with the reason, and keeps what it inserted', async (t) => {
  const f = await tablesFixture(t)
  cleanQueue(t, f)
  const rows = manyRows(['Code'], 600, (n) => [`c${n}`])
  const started = await start(f, { source: csvSource(rows), name: 'Gone',
    mapping: [newColumn(0, 'Code', { name: 'Code', kind: 'text' })] })
  await assert.rejects(run(f, started.id, csvSource(rows, { failAfter: 550 })), /worker killed/)
  await deleteTable(f.deps, f.viewer, started.tableId)
  const failed = await run(f, started.id, csvSource(rows))
  assert.equal(failed?.state, 'failed')
  assert.equal(failed?.failure?.code, 'not_available')
  assert.equal(failed?.rowsDone, 500)
})

dbTest('a file without a heading row keeps its first row, through preview, start and the job', async (t) => {
  const f = await tablesFixture(t)
  cleanQueue(t, f)
  const files = {
    csv: csvSource([['Hall', '120'], ['Barn', '80', null], [null, null], ['Loft', '30']]),
    xlsx: memorySource({ Venues: [['Hall', 120], ['Barn', 80], ['Loft', 30, null]] }),
  }
  for (const [format, file] of Object.entries(files)) {
    const proposal = await previewImport(f.deps, file, { firstRowIsHeadings: false })
    assert.equal(proposal.firstRowIsHeadings, false)
    assert.equal(proposal.rowCount, 3, `${format}: the first row is data and is counted`)
    assert.deepEqual(proposal.columns.map((column) => [column.source, column.heading, column.name, column.kind]), [
      [0, '', 'Column 1', 'text'], [1, '', 'Column 2', 'integer'],
    ], `${format}: columns are named by place`)
    assert.equal(proposal.columns[0]!.samples[0], 'Hall')
    const name = `Venues ${format}`
    const started = await start(f, { source: file, name, firstRowIsHeadings: false, mapping: [
      newColumn(0, '', { name: 'Venue', kind: 'text' }), newColumn(1, '', { name: 'Seats', kind: 'integer' })] })
    assert.equal(started.rowsTotal, 3)
    assert.equal(started.source.firstRowIsHeadings, false)
    const done = await run(f, started.id, file)
    assert.deepEqual([done?.state, done?.rowsDone, done?.rowsSkipped], ['done', 3, 0])
    const live = await liveRows(f, `venues_${format}`, 'venue')
    assert.deepEqual([live.rows, live.uniques], [3, 3], `${format}: Hall, the first row, is in the table`)
    await assert.rejects(start(f, { source: file, name: `${name} again`, firstRowIsHeadings: false,
      mapping: [newColumn(2, '', { name: 'Extra', kind: 'text' })] }), (error) =>
      isTeamDataRefusal(error, 'unknown_column') && error.refusal.path === '/mapping/0/source',
    'a column past the widest row is not in the file')
  }
  const withHeadings = await previewImport(f.deps, files.csv)
  assert.deepEqual([withHeadings.firstRowIsHeadings, withHeadings.rowCount, withHeadings.columns[0]!.name],
    [true, 2, 'Hall'], 'by default the first row is the headings')
})

dbTest('a queued import survives a missing main-database enqueue and is removed with its purged table', async t => {
  const f = await tablesFixture(t)
  cleanQueue(t, f)
  const file = csvSource([['Seats'], ['many']])
  const unavailable = f.prisma.$extends({ query: { $executeRaw: () => { throw new Error('queue unavailable') } } })
  const started = await startImport({ ...f.deps, prisma: unavailable as typeof f.prisma }, f.viewer, {
    source: file, name: 'Recovered', mapping: [newColumn(0, 'Seats', { name: 'Seats', kind: 'integer' })],
  })
  const jobs = () => f.prisma.queueJob.findMany({ where: { idempotencyKey: `team-data.import:${started.id}` } })
  assert.equal((await jobs()).length, 0)
  await f.connections.withTeamDatabase(f.team.id, 'write', session => dispatchTableImports(f.connections, session))
  await f.connections.withTeamDatabase(f.team.id, 'write', session => dispatchTableImports(f.connections, session))
  const [job, ...duplicates] = await jobs()
  assert.deepEqual((job?.payload as { actor: unknown }).actor, f.viewer.actor)
  assert.equal(duplicates.length, 0)
  assert.equal((await run(f, started.id, file))?.skipped[0]?.value, 'many')
  await deleteTable(f.deps, f.viewer, started.tableId)
  await emptyTableBin(f.deps, f.viewer)
  await f.connections.withTeamDatabase(f.team.id, 'read', async ({ client }) => {
    assert.equal((await client.query('SELECT 1 FROM td.imports WHERE id = $1', [started.id])).rowCount, 0)
  })
})

dbTest('a format-2 import reuses its person and asks for a new request when its agent run is lost', async t => {
  const f = await tablesFixture(t)
  cleanQueue(t, f)
  const file = csvSource([['Label'], ['one']])
  const person = await start(f, { source: file, name: 'Legacy imports',
    mapping: [newColumn(0, 'Label', { name: 'Label', kind: 'text' })] })
  const agent = await start(f, { source: file, intoTable: person.tableId, mapping: [{ source: 0, heading: 'Label', into: 'label' }] })
  const own = [person.id, agent.id]
  await f.prisma.queueJob.deleteMany({ where: { idempotencyKey: { in: own.map(id => `team-data.import:${id}`) } } })
  await f.connections.withTeamDatabase(f.team.id, 'write', async session => {
    await session.client.query(`UPDATE td.imports SET dispatch_actor = DEFAULT, created_at = now() - interval '2 hours'
      WHERE id = ANY($1::uuid[])`, [own])
    await session.client.query('UPDATE td.imports SET created_by = $2 WHERE id = $1', [agent.id, `agent:${randomUUID()}`])
    await dispatchTableImports(f.connections, session)
  })
  const job = await f.prisma.queueJob.findFirstOrThrow({ where: { idempotencyKey: `team-data.import:${person.id}` } })
  assert.deepEqual((job.payload as { actor: unknown }).actor, f.viewer.actor)
  assert.equal((await progress(f, agent.id)).state, 'failed')
  assert.equal(await f.prisma.queueJob.count({ where: { idempotencyKey: `team-data.import:${agent.id}` } }), 0)
})
