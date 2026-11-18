import type { TableQueryResult } from '@nessie/schemas'

import { inTeamDatabase, loadReadableCatalogs, loadReadableTable, nowOf } from '../catalog/load.js'
import type { TableCatalog, TableViewer, TeamDataDeps } from '../types.js'
import { runQuery } from './run.js'

// A query for a viewer: the table they may read, the other tables they may
// read for `inTable`, in a read-only session. What the API route, the agent
// tool and the MCP tool call. docs/plans/2026-11-17-team-databases/data-and-queries.md

export type TableQueryOptions = {
  /** An IANA zone: the team's when it has one, `UTC` otherwise. */
  timeZone: string
}

/** Run a query document on a table the viewer may read; its `from` must be that table's key. */
export const queryTable = async (
  deps: TeamDataDeps, viewer: TableViewer, tableKeyOrId: string, query: unknown, options: TableQueryOptions,
): Promise<TableQueryResult> => inTeamDatabase(deps, viewer, 'read', async (session) => {
  const catalog = await loadReadableTable(session, viewer, tableKeyOrId)
  const otherTables = await loadReadableCatalogs(session, viewer, { exceptTableId: catalog.table.id })
  return runQuery(session, query, catalog, {
    now: nowOf(deps), timeZone: options.timeZone, otherTables, encryptionKeyRing: deps.teamData.encryptionKeyRing,
  })
})

/**
 * A readable table and the other tables of the team the viewer may read, as
 * the bookkeeping holds them: what a query draft describes to the model and
 * validates its answer against. No row is read.
 */
export const loadTableQueryScope = async (
  deps: TeamDataDeps, viewer: TableViewer, tableKeyOrId: string,
): Promise<{ catalog: TableCatalog; otherTables: TableCatalog[] }> =>
  inTeamDatabase(deps, viewer, 'read', async (session) => {
    const catalog = await loadReadableTable(session, viewer, tableKeyOrId)
    return { catalog, otherTables: await loadReadableCatalogs(session, viewer, { exceptTableId: catalog.table.id }) }
  })
