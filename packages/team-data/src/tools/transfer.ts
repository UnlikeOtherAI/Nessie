import {
  type AuthorizedActionContext, TableColumnDefinitionSchema, type TableExportToolInput,
  type TableImportMappingEntry, type TableImportProposal,
  type TableImportFileRequest, type TableImportToolInput,
} from '@nessie/schemas'

import { getTable } from '../catalog/tables.js'
import { isTeamDataRefusal } from '../errors.js'
import { exportTable, type TableExportFile } from '../transfer/export.js'
import { getImport } from '../transfer/job.js'
import { previewImport } from '../transfer/preview.js'
import type { TableImportSource } from '../transfer/source.js'
import { startImport } from '../transfer/start.js'
import type { TableViewer, TeamDataDeps } from '../types.js'
import { getTableDetail } from '../views/service.js'
import { tableAudience, type TableAudience } from './plan.js'

// `table_import` and `table_export` for the builtins and their MCP mirrors.
// Opening the file is the surface's: it checks the caller may read it, the way
// that surface's other file reads do, and records what the read brings in.
// docs/plans/2026-11-17-team-databases/access-and-agents.md → "Agent tools"

export type TableToolTransfer = {
  origin?: AuthorizedActionContext
  /** The file a call names, as the caller may read it. Throws a refusal for one they may not. */
  importSource: (request: TableImportFileRequest) => Promise<TableImportSource>
  /** An agent's import: the project of its run's room, which the job may also reach. */
  roomProjectId?: string | null
}

type ImportOutcome = {
  result: Record<string, unknown>
  reads: TableAudience[]
  card: { ref: { tableId: string; projectId?: string }; table: string } | null
}

/** A table's audience even after it was deleted: an import into it stays readable by its readers. */
const audienceOfTable = async (deps: TeamDataDeps, viewer: TableViewer, tableId: string) => {
  try {
    return (await getTable(deps, viewer, tableId)).table
  } catch (error) {
    if (!isTeamDataRefusal(error, 'not_available')) throw error
    return (await getTableDetail(deps, viewer, tableId, { deleted: true })).table
  }
}

/**
 * The proposal as a mapping: every proposed column a new one, or for an
 * existing table the column of the same key when it has one.
 */
const proposedMapping = async (
  deps: TeamDataDeps, viewer: TableViewer, proposal: TableImportProposal, intoTable: string | undefined,
): Promise<TableImportMappingEntry[]> => {
  const existing = intoTable === undefined ? new Set<string>()
    : new Set((await getTable(deps, viewer, intoTable)).columns.map((column) => column.key))
  return proposal.columns.map((column) => existing.has(column.key)
    ? { source: column.source, heading: column.heading, into: column.key }
    : { source: column.source, heading: column.heading, column: TableColumnDefinitionSchema.parse({
      name: column.name, key: column.key, kind: column.kind, options: column.options }) })
}

/** Preview, start, or report on an import. */
export const runImportTool = async (
  deps: TeamDataDeps, viewer: TableViewer, input: TableImportToolInput, transfer: TableToolTransfer,
): Promise<ImportOutcome> => {
  if (input.source === undefined) {
    if (input.importId === undefined) throw new Error('[team-data] an import call names a source or an import')
    const progress = await getImport(deps, viewer, input.importId)
    const table = await audienceOfTable(deps, viewer, progress.tableId)
    return { result: { import: progress }, reads: [tableAudience(viewer.teamId, table)], card: null }
  }
  const source = await transfer.importSource(input.source)
  const sheet = input.source.sheet
  const reading = {
    ...(sheet !== undefined ? { sheet } : {}),
    ...(input.firstRowIsHeadings !== undefined ? { firstRowIsHeadings: input.firstRowIsHeadings } : {}),
  }
  if (!input.start) {
    const proposal = await previewImport(deps, source, reading)
    return { result: { proposal }, reads: [], card: null }
  }
  const mapping = input.columns ?? await proposedMapping(deps, viewer,
    await previewImport(deps, source, reading), input.intoTable)
  const started = await startImport(deps, viewer, {
    source, mapping, origin: transfer.origin, roomProjectId: transfer.roomProjectId ?? null, ...reading,
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.intoTable !== undefined ? { intoTable: input.intoTable } : {}),
  })
  const table = await audienceOfTable(deps, viewer, started.tableId)
  return {
    result: { import: started },
    reads: [tableAudience(viewer.teamId, table)],
    card: {
      ref: { tableId: table.id, ...(table.projectId ? { projectId: table.projectId } : {}) },
      table: table.name,
    },
  }
}

/** A whole table, or every row a query matches, as a file, without the page limit. */
export const runExportTool = async (
  deps: TeamDataDeps, viewer: TableViewer, input: TableExportToolInput,
): Promise<{
  file: TableExportFile
  reads: TableAudience[]
  table: { id: string; key: string; name: string; projectId: string | null }
}> => {
  const { table } = await getTable(deps, viewer, input.table)
  const file = await exportTable(deps, viewer, { table: table.id, format: input.format,
    ...(input.query !== undefined ? { query: input.query } : {}) })
  return { file, reads: [tableAudience(viewer.teamId, table)],
    table: { id: table.id, key: table.key, name: table.name, projectId: table.projectId } }
}
