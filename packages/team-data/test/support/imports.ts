import type { TestContext } from 'node:test'

import {
  getImport, loadTableCatalog, quoteIdent, quoteTdTable, runImportJob, startImport,
  type StartImportInput, type TableImportSource, type TableViewer,
} from '../../src/index.js'
import type { TablesFixture } from '../tables-fixture.js'

// Starting an import and running its job in a test, as the worker would: the
// job opens the source the test hands it. The queue rows `startImport` adds
// are removed when the test ends (no worker runs in a test).

export const cleanQueue = (t: TestContext, f: TablesFixture) => {
  t.after(async () => {
    await f.prisma.$executeRaw`DELETE FROM queue_jobs WHERE topic IN ('team-data.import','team-data.import.authorized')
      AND payload->>'teamId' = ${f.team.id}`
  })
}

export const start = (f: TablesFixture, input: StartImportInput, viewer: TableViewer = f.viewer) =>
  startImport(f.deps, viewer, input)

export const run = (f: TablesFixture, importId: string, source: TableImportSource, viewer: TableViewer = f.viewer) =>
  runImportJob(f.deps, viewer, { importId, openSource: async () => source })

export const progress = (f: TablesFixture, importId: string) => getImport(f.deps, f.viewer, importId)

/** Live rows of a table and the distinct values of one of its columns, read straight from the team database. */
export const liveRows = (f: TablesFixture, table: string, column: string) =>
  f.connections.withTeamDatabase(f.team.id, 'read', async (session) => {
    const catalog = await loadTableCatalog(session, table)
    const physical = catalog.columns.find((candidate) => candidate.key === column)?.physical
    if (!physical) throw new Error(`no column ${column}`)
    const result = await session.client.query<{ rows: number; uniques: number }>(
      `SELECT count(*)::int AS "rows", count(DISTINCT ${quoteIdent(physical)})::int AS "uniques"
        FROM ${quoteTdTable(catalog.table.physical)} WHERE _deleted_at IS NULL`)
    return { ...result.rows[0]!, rowCount: catalog.table.rowCount }
  })
