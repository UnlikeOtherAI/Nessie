import type { TableCardRef, TableQuery, TableToolCall } from '@nessie/schemas'

import { createTable, getTable, listTables } from '../catalog/tables.js'
import { TableQueryRefusedError } from '../query/refusals.js'
import { queryTable } from '../query/table-query.js'
import { writeRows } from '../rows/write.js'
import type { TableExportFile } from '../transfer/export.js'
import type { TableViewer, TeamDataDeps } from '../types.js'
import { createViewOfTable, getTableDetail, updateViewOfTable } from '../views/service.js'
import { alterTable } from './alter.js'
import { runExportTool, runImportTool, type TableToolTransfer } from './transfer.js'
import { tableAudience, type TableAudience } from './plan.js'

// The one implementation behind the `table_*` builtins and the
// `nessie_table_*` MCP mirrors: each calls the function a person's click
// calls, with the viewer the surface resolved. What differs between the two
// surfaces is passed in: how many rows a call may answer, and the zone
// relative time reads in. docs/plans/2026-11-17-team-databases/access-and-agents.md → "Agent tools"

/**
 * The zone relative time reads in. Neither a team nor an organisation has a
 * time zone in the product today, so every tool reads UTC, as the routes do.
 */
export const TABLE_TOOL_TIME_ZONE = 'UTC'

/** At most this many rows, and rows times columns, a query answers; null for no limit beyond the query's own. */
export type TableQueryAnswerLimit = { maxRows: number; maxCells: number } | null

export type TableToolOptions = {
  answerLimit: TableQueryAnswerLimit
  /** An IANA zone: the team's when it has one, `UTC` otherwise. */
  timeZone: string
  /** How the surface opens an import's file; required for `table_import`. */
  transfer?: TableToolTransfer
}

export type TableToolOutcome = {
  /** What the caller is answered. */
  result: Record<string, unknown>
  /** The tables whose names, columns or rows the result shows. */
  reads: TableAudience[]
  /** The table a write changed and its history entry, for `table.changed`; null when nothing was recorded. */
  changed: { tableId: string; seq: number } | null
  /** A table or view a person should be pointed at in the conversation, with the names it is called by. */
  card: { ref: TableCardRef; table: string; view?: string } | null
  /** `table_export`'s file, for the surface to deliver. */
  file?: TableExportFile
}

const changedOf = (tableId: string, seq: number | null): TableToolOutcome['changed'] =>
  seq === null ? null : { tableId, seq }

const cardOf = (
  table: { id: string; name: string; projectId: string | null }, view?: { id: string; name: string },
): TableToolOutcome['card'] => ({
  ref: {
    tableId: table.id,
    ...(view ? { viewId: view.id } : {}),
    ...(table.projectId ? { projectId: table.projectId } : {}),
  },
  table: table.name,
  ...(view ? { view: view.name } : {}),
})

const widthOf = (query: TableQuery, liveColumns: number): number => query.mode === 'records'
  ? query.select?.length ?? liveColumns
  : Math.max(1, query.dimensions.length + query.metrics.length)

/**
 * Refused, never truncated: a query that would answer more rows, or more
 * cells, than the limit says how many it asked for and a `take` that fits.
 */
const assertAnswerFits = (query: TableQuery, liveColumns: number, limit: TableQueryAnswerLimit): void => {
  if (!limit) return
  const width = widthOf(query, liveColumns)
  const cells = query.take * width
  if (query.take <= limit.maxRows && cells <= limit.maxCells) return
  const fits = Math.max(1, Math.min(limit.maxRows, Math.floor(limit.maxCells / width)))
  const rows = query.mode === 'records' ? 'rows' : 'groups'
  throw new TableQueryRefusedError([{
    code: 'invalid_document',
    path: '/query/take',
    message: `You get at most ${limit.maxRows} ${rows} and ${limit.maxCells.toLocaleString('en-GB')} cells a call. `
      + `This query asks for ${query.take} ${rows} of ${width} ${width === 1 ? 'column' : 'columns'}, `
      + `${cells.toLocaleString('en-GB')} cells. Use "take": ${fits}${query.mode === 'records'
        ? ', or name fewer columns in "select"' : ''}, and page on with the "cursor".`,
    count: cells,
    alternatives: [`take: ${fits}`],
  }])
}

const listed = async (deps: TeamDataDeps, viewer: TableViewer, projectId?: string): Promise<TableToolOutcome> => {
  const { database, tables: readable, limits } = await listTables(deps, viewer)
  const tables = projectId ? readable.filter(table => table.projectId === projectId) : readable
  return {
    result: {
      database,
      tables: tables.map((table) => ({
        key: table.key, name: table.name, description: table.description, rows: table.rowCount,
        columns: table.columnCount, visibleTo: table.projectId === null ? 'team' : { projectId: table.projectId },
      })),
      limits,
    },
    reads: tables.map((table) => tableAudience(viewer.teamId, table)),
    changed: null,
    card: null,
  }
}

/** Run one parsed call for this viewer. Refusals are thrown as team-data refusals. */
export const runTableTool = async (
  deps: TeamDataDeps, viewer: TableViewer, call: TableToolCall, options: TableToolOptions,
): Promise<TableToolOutcome> => {
  const audience = (table: { projectId: string | null }) => [tableAudience(viewer.teamId, table)]
  switch (call.tool) {
    case 'table_list':
      return listed(deps, viewer, call.input.projectId)
    case 'table_describe': {
      const detail = await getTableDetail(deps, viewer, call.input.table)
      return {
        result: { table: detail.table, columns: detail.columns, views: detail.views,
          limits: { ...deps.teamData.settings.limits, ...(options.answerLimit
            ? { queryRows: options.answerLimit.maxRows, queryCells: options.answerLimit.maxCells } : {}) } },
        reads: audience(detail.table), changed: null, card: null,
      }
    }
    case 'table_query': {
      const { query } = call.input
      const { table, columns } = await getTable(deps, viewer, query.from)
      assertAnswerFits(query, columns.length, options.answerLimit)
      const result = await queryTable(deps, viewer, table.id, query, { timeZone: options.timeZone })
      return { result, reads: audience(table), changed: null, card: null }
    }
    case 'table_create': {
      const created = await createTable(deps, viewer, call.input)
      return { result: { table: created.table, columns: created.columns }, reads: audience(created.table),
        changed: changedOf(created.table.id, created.seq), card: cardOf(created.table) }
    }
    case 'table_alter': {
      const altered = await alterTable(deps, viewer, call.input)
      return { result: altered.result, reads: audience(altered.table),
        changed: changedOf(altered.table.id, altered.seq), card: null }
    }
    case 'table_rows_write': {
      const { table } = await getTable(deps, viewer, call.input.table)
      // The table it was planned against, by id, so a rename in between cannot point the write elsewhere.
      const result = await writeRows(deps, viewer, { ...call.input, table: table.id }, { timeZone: options.timeZone })
      return { result, reads: audience(table), changed: changedOf(table.id, result.seq), card: null }
    }
    case 'table_import': {
      if (!options.transfer) throw new Error('[team-data] an import needs the surface\'s file reader')
      const imported = await runImportTool(deps, viewer, call.input, options.transfer)
      return { ...imported, changed: null }
    }
    case 'table_export': {
      const exported = await runExportTool(deps, viewer, call.input)
      return { result: { table: exported.table, filename: exported.file.filename, rows: exported.file.rows },
        reads: exported.reads, changed: null, card: null, file: exported.file }
    }
    case 'table_view_save': {
      const { table: key, name, query, viewId } = call.input
      const { table } = await getTable(deps, viewer, key)
      const view = viewId
        ? await updateViewOfTable(deps, viewer, table.id, viewId, { name, query })
        : await createViewOfTable(deps, viewer, table.id, { name, query })
      // A view is a way of looking, not data: saving one writes no history, so it announces nothing.
      return { result: { view, table: { id: table.id, key: table.key, name: table.name } }, reads: audience(table),
        changed: null, card: cardOf(table, view) }
    }
  }
}
