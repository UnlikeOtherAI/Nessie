import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import {
  createTable, deleteTable, emptyTableBin, getTable, isTeamDataRefusal, listTables, purgeTeamDatabases, readTableBin,
  readTableHistory, removeColumn, resolveTableViewerForUser, updateTable, writeRows,
} from '../src/index.js'
import { canModifyProject } from '@nessie/team-admin'

import { dbTest, fakeViewer, tablesFixture } from './tables-fixture.js'

// The history reader, the bin, the daily purge, and who may read a table.
// docs/plans/2026-11-17-team-databases/storage.md → "Undo", access-and-agents.md → "Who may do what"

dbTest('history reads newest first by cursor; a bad cursor is refused', async (t) => {
  const f = await tablesFixture(t)
  const { table } = await createTable(f.deps, f.viewer, { name: 'Log', columns: [{ name: 'Note', kind: 'text' }] })
  for (let index = 0; index < 11; index += 1) {
    await writeRows(f.deps, f.viewer, { table: 'log', mode: 'insert', rows: [{ values: { note: `n${index}` } }] })
  }
  const first = await readTableHistory(f.deps, f.viewer, table.id, { limit: 7 })
  assert.deepEqual(first.entries.map((entry) => entry.seq), [12, 11, 10, 9, 8, 7, 6])
  assert.ok(first.cursor)
  const second = await readTableHistory(f.deps, f.viewer, table.id, { limit: 7, cursor: first.cursor })
  assert.deepEqual(second.entries.map((entry) => entry.seq), [5, 4, 3, 2, 1])
  assert.equal(second.entries.at(-1)?.kind, 'table.create')
  assert.equal(second.cursor, undefined)
  assert.match(second.entries.at(-1)!.actor, /^user:/)
  await assert.rejects(readTableHistory(f.deps, f.viewer, table.id, { cursor: 'x' }),
    (error: unknown) => isTeamDataRefusal(error, 'invalid_cursor'))
})

dbTest('the bin lists deleted tables, removed columns and deleted rows; emptying it removes them for good', async (t) => {
  const f = await tablesFixture(t)
  const kept = await createTable(f.deps, f.viewer, { name: 'Kept', columns: [
    { name: 'A', kind: 'text' }, { name: 'B', kind: 'text' }] })
  const gone = await createTable(f.deps, f.viewer, { name: 'Gone' })
  await writeRows(f.deps, f.viewer, { table: 'kept', mode: 'insert', rows: [{ id: 'r1', values: { a: '1' } },
    { id: 'r2', values: { a: '2' } }] })
  await writeRows(f.deps, f.viewer, { table: 'kept', mode: 'delete', ids: ['r1'] })
  await removeColumn(f.deps, f.viewer, 'kept', kept.columns[1]!.id)
  await deleteTable(f.deps, f.viewer, gone.table.id)
  const bin = await readTableBin(f.deps, f.viewer)
  assert.deepEqual(bin.deletedTables.map((table) => table.key), ['gone'])
  assert.equal(bin.tables[0]!.deletedRowCount, 1)
  assert.deepEqual(bin.tables[0]!.removedColumns.map((column) => column.key), ['b'])
  await assert.rejects(emptyTableBin(f.deps, fakeViewer(f.base, { actor: { kind: 'agent', agentId: 'x', runId: null } })))
  assert.deepEqual(await emptyTableBin(f.deps, f.viewer), { tables: 1, columns: 1, rows: 1, idempotency: 0 })
  assert.deepEqual(await readTableBin(f.deps, f.viewer), { deletedTables: [], tables: [] })
  assert.equal((await getTable(f.deps, f.viewer, 'kept')).table.rowCount, 1)
})

dbTest('the daily purge removes what is older than 30 days, once a day per database', async (t) => {
  const f = await tablesFixture(t)
  const { table } = await createTable(f.deps, f.viewer, { name: 'Old', columns: [{ name: 'A', kind: 'text' }] })
  await writeRows(f.deps, f.viewer, { table: 'old', mode: 'insert', idempotencyKey: 'k',
    rows: [{ id: 'r1', values: { a: '1' } }, { id: 'r2', values: { a: '2' } }] })
  await writeRows(f.deps, f.viewer, { table: 'old', mode: 'delete', ids: ['r1'] })
  f.setNow(new Date('2026-12-01T09:00:00Z'))
  await writeRows(f.deps, f.viewer, { table: 'old', mode: 'delete', ids: ['r2'] })
  const at = new Date('2026-12-18T09:00:00Z')
  const walk = await purgeTeamDatabases(f.connections, { now: () => at })
  assert.ok(walk.purged >= 1)
  const bin = await readTableBin(f.deps, f.viewer)
  assert.equal(bin.tables.find((entry) => entry.table.id === table.id)?.deletedRowCount, 1, 'r2 is 17 days old')
  const again = await purgeTeamDatabases(f.connections, { now: () => new Date(at.getTime() + 3_600_000) })
  const mine = await f.connections.withTeamDatabase(f.team.id, 'read', async ({ client }) =>
    (await client.query<{ n: string }>('SELECT count(*)::text AS n FROM td.idempotency')).rows[0]!.n)
  assert.equal(mine, '0', 'a key older than a day is gone')
  assert.ok(again.skipped >= 1, 'an hour later the database is not claimed again')
})

dbTest('a project\'s table is its readers\' only; widening it to the team is a person\'s who may modify it', async (t) => {
  const f = await tablesFixture(t)
  const project = await f.prisma.project.create({ data: { organizationId: f.organization.id, name: 'Closed',
    teamId: f.team.id, visibility: 'protected' } })
  const [member, outsider] = [await f.user(), await f.user()]
  for (const user of [member, outsider]) {
    await f.prisma.organizationMember.create({ data: { organizationId: f.organization.id, userId: user.id } })
  }
  await f.prisma.projectMember.create({ data: { projectId: project.id, userId: member.id } })
  const viewerOf = (userId: string) => resolveTableViewerForUser(f.prisma,
    { organizationId: f.organization.id, teamId: f.team.id, userId }, { canModifyProject })
  const memberViewer = await viewerOf(member.id)
  const outsiderViewer = await viewerOf(outsider.id)
  await createTable(f.deps, memberViewer, { name: 'Team list' })
  const closed = await createTable(f.deps, memberViewer, { name: 'Closed list', projectId: project.id })
  await assert.rejects(createTable(f.deps, outsiderViewer, { name: 'Sneaky', projectId: project.id }),
    (error: unknown) => isTeamDataRefusal(error, 'not_available'))
  assert.deepEqual((await listTables(f.deps, outsiderViewer)).tables.map((table) => table.key), ['team_list'])
  assert.equal((await listTables(f.deps, memberViewer)).tables.length, 2)
  for (const attempt of [
    () => getTable(f.deps, outsiderViewer, closed.table.id),
    () => writeRows(f.deps, outsiderViewer, { table: 'closed_list', mode: 'delete', ids: ['x'] }),
    () => readTableHistory(f.deps, outsiderViewer, closed.table.id),
  ]) await assert.rejects(attempt, (error: unknown) => isTeamDataRefusal(error, 'not_available'))
  const detail = await getTable(f.deps, memberViewer, closed.table.id)
  assert.deepEqual(detail.access, { canRead: true, canEdit: true, canWidenToTeam: true })
  const agent = fakeViewer(f.base, { actor: { kind: 'agent', agentId: randomUUID(), runId: null },
    reads: [project.id], widens: [project.id] })
  assert.equal((await getTable(f.deps, agent, closed.table.id)).access.canWidenToTeam, false)
  await assert.rejects(updateTable(f.deps, agent, closed.table.id, { projectId: null }),
    (error: unknown) => isTeamDataRefusal(error, 'widen_needs_person'))
  const widened = await updateTable(f.deps, memberViewer, closed.table.id, { projectId: null })
  assert.equal(widened.table.projectId, null)
  assert.equal((await listTables(f.deps, outsiderViewer)).tables.length, 2)
})

dbTest('another team\'s table id is not found, because it is not in this database', async (t) => {
  const f = await tablesFixture(t)
  const g = await tablesFixture(t)
  const { table } = await createTable(f.deps, f.viewer, { name: 'Ours' })
  await createTable(g.deps, g.viewer, { name: 'Theirs' })
  await assert.rejects(getTable(g.deps, g.viewer, table.id), (error: unknown) => isTeamDataRefusal(error, 'not_available'))
})

dbTest('a public project\'s table is every team member\'s, with nothing granted', async (t) => {
  const f = await tablesFixture(t)
  const project = await f.prisma.project.create({ data: { organizationId: f.organization.id, name: 'Open',
    teamId: f.team.id, visibility: 'public' } })
  const [creator, newcomer] = [await f.user(), await f.user()]
  for (const user of [creator, newcomer]) {
    await f.prisma.organizationMember.create({ data: { organizationId: f.organization.id, userId: user.id } })
  }
  const viewerOf = (userId: string) => resolveTableViewerForUser(f.prisma,
    { organizationId: f.organization.id, teamId: f.team.id, userId }, { canModifyProject })
  const { table } = await createTable(f.deps, await viewerOf(creator.id),
    { name: 'Open list', projectId: project.id })
  // Neither person is a member of the project, and nobody was given anything.
  const viewer = await viewerOf(newcomer.id)
  assert.deepEqual((await listTables(f.deps, viewer)).tables.map((item) => item.key), ['open_list'])
  const detail = await getTable(f.deps, viewer, table.id)
  assert.equal(detail.access.canRead, true)
  assert.equal(detail.access.canEdit, true)
})

// docs/standards/project-guests.md: a guest has the tables of their projects, never the whole team's.
dbTest('a guest of the team has their projects\' tables and not the whole team\'s', async (t) => {
  const f = await tablesFixture(t)
  const project = await f.prisma.project.create({ data: { organizationId: f.organization.id, name: 'Shared',
    teamId: f.team.id, visibility: 'protected' } })
  const open = await f.prisma.project.create({ data: { organizationId: f.organization.id, name: 'Open to the team',
    teamId: f.team.id, visibility: 'public' } })
  const [member, guest] = [await f.user(), await f.user()]
  for (const user of [member, guest]) {
    await f.prisma.organizationMember.create({ data: { organizationId: f.organization.id, userId: user.id } })
    await f.prisma.projectMember.create({ data: { projectId: project.id, userId: user.id } })
  }
  await f.prisma.guestSetup.create({ data: { teamId: f.team.id, userId: guest.id, standingId: 'accepted' } })
  const viewerOf = (userId: string) => resolveTableViewerForUser(f.prisma,
    { organizationId: f.organization.id, teamId: f.team.id, userId }, { canModifyProject })
  const [memberViewer, guestViewer] = [await viewerOf(member.id), await viewerOf(guest.id)]
  const whole = await createTable(f.deps, memberViewer, { name: 'Salaries', columns: [{ name: 'Pay', kind: 'text' }] })
  const other = await createTable(f.deps, memberViewer, { name: 'Elsewhere', projectId: open.id })
  await createTable(f.deps, memberViewer, { name: 'Plan', projectId: project.id,
    columns: [{ name: 'Step', kind: 'text' }] })
  assert.equal((await listTables(f.deps, memberViewer)).tables.length, 3)
  assert.deepEqual((await listTables(f.deps, guestViewer)).tables.map((table) => table.key), ['plan'])
  for (const attempt of [
    () => getTable(f.deps, guestViewer, whole.table.id),
    () => getTable(f.deps, guestViewer, other.table.id),
    () => readTableHistory(f.deps, guestViewer, whole.table.id),
    () => writeRows(f.deps, guestViewer, { table: 'salaries', mode: 'insert', rows: [{ values: { pay: '1' } }] }),
    () => createTable(f.deps, guestViewer, { name: 'For everybody' }),
  ]) await assert.rejects(attempt, (error: unknown) => isTeamDataRefusal(error, 'not_available'))
  await writeRows(f.deps, guestViewer, { table: 'plan', mode: 'insert', rows: [{ values: { step: 'first' } }] })
  assert.equal((await getTable(f.deps, memberViewer, 'plan')).table.rowCount, 1)
})
