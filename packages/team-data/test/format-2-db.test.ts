import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { getImport, readTeamDataFormat, TEAM_DATA_FORMAT_VERSION, createTable } from '../src/index.js'
import { dbTest, tablesFixture } from './tables-fixture.js'

// Format migration 2: a failed import's reason in `td.imports.failure`. A
// database still at format 1 is brought to 2 the next time it is opened, and
// an import that failed before the upgrade, with its reason inside `mapping`,
// still reads. docs/plans/2026-11-17-team-databases/storage.md → "Format migrations"

dbTest('a database at format 1 upgrades when opened, and an earlier failure still reads', async (t) => {
  const f = await tablesFixture(t)
  const { table } = await createTable(f.deps, f.viewer, { name: 'Hospody', columns: [{ name: 'Název', kind: 'text' }] })
  const importId = randomUUID()
  const reason = { code: 'limit_rows', path: '', message: 'Tabulka pojme nejvýše 5 řádků.' }
  // As a format-1 build left it: no failure column, and the reason inside the mapping.
  await f.connections.withTeamDatabase(f.team.id, 'write', async ({ client }) => {
    await client.query('ALTER TABLE td.imports DROP COLUMN execution_actor, DROP COLUMN dispatch_actor, DROP COLUMN failure, DROP CONSTRAINT imports_table_id_fkey')
    await client.query(`UPDATE td.meta SET value = to_jsonb(1) WHERE key = 'format_version'`)
    await client.query(`INSERT INTO td.imports (id, table_id, state, source, mapping, rows_total, rows_done,
      rows_skipped, skipped, created_at, created_by, updated_at)
      VALUES ($1, $2, 'failed', $3::jsonb, $4::jsonb, 9, 5, 0, '[]', now(), 'system', now())`,
    [importId, table.id, JSON.stringify({ kind: 'attachment', id: randomUUID(), name: 'hospody.csv', format: 'csv',
      attachmentId: randomUUID(), versionId: null, sheet: null }),
    JSON.stringify({ columns: [], failure: reason })])
  })
  await f.prisma.teamDatabase.update({ where: { teamId: f.team.id }, data: { formatVersion: 1 } })
  await f.connections.forgetTeam(f.team.id)

  const read = await getImport(f.deps, f.viewer, importId)
  assert.deepEqual(read.failure, reason, 'the reason a format-1 build kept in the mapping')
  assert.equal(read.state, 'failed')
  assert.equal(read.source.firstRowIsHeadings, true, 'an import recorded before the switch read a heading row')
  const after = await f.connections.withTeamDatabase(f.team.id, 'read', async ({ client }) => ({
    format: await readTeamDataFormat(client),
    column: (await client.query(`SELECT 1 FROM information_schema.columns WHERE table_schema = 'td'
      AND table_name = 'imports' AND column_name = 'failure'`)).rowCount,
  }))
  assert.deepEqual(after, { format: { version: TEAM_DATA_FORMAT_VERSION, minReaderVersion: 1 }, column: 1 })
  const row = await f.prisma.teamDatabase.findUniqueOrThrow({ where: { teamId: f.team.id } })
  assert.equal(row.formatVersion, TEAM_DATA_FORMAT_VERSION)
})
