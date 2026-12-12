import type { TableToolCall } from '@nessie/schemas'

import { getTable, listTables } from '../catalog/tables.js'
import { teamDatabaseRefusal } from '../errors.js'
import { readTableBin } from '../history/bin.js'
import type { TableViewer, TeamDataDeps } from '../types.js'
import { referencedTableKeys } from './references.js'

// Before a call runs: whose table it writes into, and which other tables its
// filters read. The surface stamps the reads and holds a write to what the
// run has read, both before anything changes.
// docs/plans/2026-11-17-team-databases/access-and-agents.md → "Disclosure"

/** A table's audience: the whole team for the team's table, the project for a project's. */
export type TableAudience = { scopeType: 'team' | 'project'; scopeId: string }

export const tableAudience = (teamId: string, table: { projectId: string | null }): TableAudience =>
  table.projectId === null ? { scopeType: 'team', scopeId: teamId } : { scopeType: 'project', scopeId: table.projectId }

export type TableToolPlan = {
  /** Where a write publishes: the audience whose to read everything the run read must be. Null for a read. */
  publishesTo: TableAudience | null
  /** The tables the call's filters look into, besides the one it names. */
  reads: TableAudience[]
}

/** The newest table of this key in the bin the viewer may read. */
const deletedTable = async (deps: TeamDataDeps, viewer: TableViewer, key: string) => {
  const { deletedTables } = await readTableBin(deps, viewer)
  const matches = deletedTables.filter((table) => table.key === key)
    .sort((a, b) => (b.deletedAt ?? '').localeCompare(a.deletedAt ?? ''))
  const table = matches[0]
  if (!table) throw teamDatabaseRefusal('not_available')
  return table
}

/** The live or deleted table a call names, as the call itself will find it. */
const targetOf = async (
  deps: TeamDataDeps, viewer: TableViewer, call: TableToolCall,
): Promise<{ id: string; projectId: string | null } | null> => {
  switch (call.tool) {
    case 'table_list':
    case 'table_describe':
    case 'table_query':
    case 'table_create':
    case 'table_export':
      return null
    case 'table_import':
      // Only a start writes: into the table it names, or a new table of the whole team's.
      if (!call.input.start) return null
      return call.input.intoTable === undefined ? { id: '', projectId: null }
        : (await getTable(deps, viewer, call.input.intoTable)).table
    case 'table_alter':
      if (call.input.action === 'restore_table') return deletedTable(deps, viewer, call.input.table)
      return (await getTable(deps, viewer, call.input.table)).table
    case 'table_rows_write':
    case 'table_view_save':
      return (await getTable(deps, viewer, call.input.table)).table
  }
}

/** Where the call writes and what its filters read; a table the viewer may not read refuses `not_available`. */
export const planTableTool = async (
  deps: TeamDataDeps, viewer: TableViewer, call: TableToolCall,
): Promise<TableToolPlan> => {
  const keys = referencedTableKeys(call)
  let reads: TableAudience[] = []
  if (keys.length > 0) {
    // Only tables the viewer may read are listed; a filter naming any other is refused when the call runs.
    const { tables } = await listTables(deps, viewer)
    reads = tables.filter((table) => keys.includes(table.key)).map((table) => tableAudience(viewer.teamId, table))
  }
  if (call.tool === 'table_create') {
    return { publishesTo: tableAudience(viewer.teamId, { projectId: call.input.projectId ?? null }), reads }
  }
  const target = await targetOf(deps, viewer, call)
  return { publishesTo: target ? tableAudience(viewer.teamId, target) : null, reads }
}
