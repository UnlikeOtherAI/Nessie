import type { TableColumn, TableSummary } from '@nessie/schemas'

import { lockTableRow, lockTableSet, selectColumns, selectTables } from '../catalog/bookkeeping.js'
import { inTeamDatabase, readableTables } from '../catalog/load.js'
import { publicColumn, publicTable } from '../catalog/tables.js'
import { quoteTdTable } from '../identifiers.js'
import { getTeamDatabaseStatus } from '../placement/index.js'
import type { TableViewer, TeamDataDeps } from '../types.js'
import { deleteRowsForGood, dropColumnForGood, dropTableForGood, type PurgeCounts } from './purge.js'

// Recently deleted: deleted tables, and per live table its removed columns and
// deleted rows, each restorable for 30 days. Only what the viewer may read.
// docs/plans/2026-11-17-team-databases/interface.md → "Recently deleted"

export type TableBin = {
  deletedTables: TableSummary[]
  tables: Array<{ table: TableSummary; removedColumns: TableColumn[]; deletedRowCount: number }>
}

/** What the bin holds for the viewer. A team with no database has an empty bin, and none is created. */
export const readTableBin = async (deps: TeamDataDeps, viewer: TableViewer): Promise<TableBin> => {
  if ((await getTeamDatabaseStatus(deps.teamData, viewer.teamId)).database !== 'ready') {
    return { deletedTables: [], tables: [] }
  }
  return inTeamDatabase(deps, viewer, 'read', async ({ client }) => {
    const deleted = await readableTables(viewer, await selectTables(client, { by: 'deleted' }))
    const tables: TableBin['tables'] = []
    for (const table of await readableTables(viewer, await selectTables(client, { by: 'live' }))) {
      const removedColumns = await selectColumns(client, table.id, 'removed')
      const deletedRowCount = Number((await client.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM ${quoteTdTable(table.physical)} WHERE _deleted_at IS NOT NULL`)).rows[0]?.n ?? 0)
      if (removedColumns.length > 0 || deletedRowCount > 0) {
        tables.push({ table: publicTable(table), removedColumns: removedColumns.map(publicColumn), deletedRowCount })
      }
    }
    return { deletedTables: deleted.map(publicTable), tables }
  })
}

/**
 * Empty the bin now: the one act with no undo, so it is a person's. Removes
 * for good every deleted table, removed column and deleted row the viewer
 * may read.
 */
export const emptyTableBin = async (deps: TeamDataDeps, viewer: TableViewer): Promise<PurgeCounts> => {
  if (viewer.actor.kind !== 'user') throw new Error('[team-data] only a person empties the bin')
  if ((await getTeamDatabaseStatus(deps.teamData, viewer.teamId)).database !== 'ready') {
    return { tables: 0, columns: 0, rows: 0, idempotency: 0 }
  }
  return inTeamDatabase(deps, viewer, 'write', async ({ client }) => {
    const counts: PurgeCounts = { tables: 0, columns: 0, rows: 0, idempotency: 0 }
    await lockTableSet(client)
    for (const table of await readableTables(viewer, await selectTables(client, { by: 'deleted' }))) {
      await dropTableForGood(client, table)
      counts.tables += 1
    }
    for (const table of await readableTables(viewer, await selectTables(client, { by: 'live' }))) {
      await lockTableRow(client, table.id)
      for (const column of await selectColumns(client, table.id, 'removed')) {
        await dropColumnForGood(client, table.physical, column)
        counts.columns += 1
      }
      counts.rows += await deleteRowsForGood(client, table.physical, null)
    }
    return counts
  })
}
