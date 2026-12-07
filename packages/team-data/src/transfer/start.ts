import { randomUUID } from 'node:crypto'

import {
  captureActorAuthorityReference, type AuthorizedActionContext, type TableColumnDefinition,
  type TableImport, type TableImportMappingEntry,
  type TeamDataImportJobActor,
} from '@nessie/schemas'

import { addColumn } from '../catalog/columns.js'
import { inTeamDatabase, loadReadableTable, nowOf } from '../catalog/load.js'
import { notAvailable, pointer, refuse } from '../catalog/refusal.js'
import { createTable } from '../catalog/tables.js'
import { ensureTeamDatabase } from '../placement/index.js'
import { tableActorRef, type TableViewer, type TeamDataDeps } from '../types.js'
import { dispatchTableImports } from './dispatch.js'
import { scanSource, tooManyRows, type SourceScan } from './scan.js'
import type { TableImportSource } from './source.js'
import { importView, insertImport, type ImportMapping } from './store.js'

// Start: the source again with the reviewed mapping. The file's headings are
// read again and a mapping naming a column the file does not have is
// refused; the proposal a caller sends back is never trusted. The team's
// database is created if there is none, the table made or matched, the
// import recorded in it, and the job queued.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "Import"

export type StartImportInput = {
  origin?: AuthorizedActionContext
  source: TableImportSource
  /** A workbook's sheet; its first when absent. */
  sheet?: string
  /** False for a file without a heading row: its first row is data. True when absent. */
  firstRowIsHeadings?: boolean
  mapping: readonly TableImportMappingEntry[]
  /** A new table's name, or `intoTable`: the table to add to, by key or id. */
  name?: string
  description?: string
  projectId?: string | null
  intoTable?: string
  /**
   * An agent's import: the project of the room its run works in, or null. The
   * job reads and writes with an unattended run's reach, so it is the only
   * project's table the job may reach.
   */
  roomProjectId?: string | null
}

/** Who the job runs as: the viewer's person, or its agent with the run and room it started from. */
const jobActorOf = (viewer: TableViewer, input: StartImportInput): TeamDataImportJobActor => {
  if (viewer.actor.kind === 'user') return { kind: 'user', userId: viewer.actor.userId }
  if (viewer.actor.kind === 'agent') {
    return { kind: 'agent', agentId: viewer.actor.agentId, runId: viewer.actor.runId,
      roomProjectId: input.roomProjectId ?? null }
  }
  throw new Error('[team-data] an import is started by a person or an agent')
}

/**
 * Every mapped file column is in the file. With a heading row it is named by
 * its heading in its place; without one, by its place alone.
 */
const assertHeadings = (scan: SourceScan, mapping: readonly TableImportMappingEntry[]): void => {
  for (const [index, entry] of mapping.entries()) {
    if (!scan.firstRowIsHeadings) {
      if (entry.source < scan.headings.length) continue
      throw refuse('unknown_column', pointer('mapping', index, 'source'),
        `The file has ${scan.headings.length} columns, so it has no column ${entry.source + 1}. `
          + 'Preview the file again.')
    }
    if (scan.headings[entry.source] !== entry.heading.trim()) {
      throw refuse('unknown_column', pointer('mapping', index, 'heading'),
        `The file has no column "${entry.heading.slice(0, 200)}" in that place. Preview the file again.`,
        { alternatives: scan.headings.slice(0, 400).map((heading) => heading.slice(0, 200)) })
    }
  }
}

type NewEntry = Extract<TableImportMappingEntry, { column: TableColumnDefinition }>
const isNew = (entry: TableImportMappingEntry): entry is NewEntry => 'column' in entry

/** A new table with one column per mapped file column, in the mapping's order. */
const intoNewTable = async (
  deps: TeamDataDeps, viewer: TableViewer, input: StartImportInput, scan: SourceScan,
): Promise<{ tableId: string; columns: ImportMapping['columns'] }> => {
  if (input.name === undefined) throw new Error('[team-data] a new table needs a name')
  const { maxRows } = deps.teamData.settings.limits
  if (scan.rowCount > maxRows) throw tooManyRows(scan.rowCount, maxRows)
  const definitions = input.mapping.map((entry, index) => {
    if (!isNew(entry)) {
      throw refuse('invalid_document', pointer('mapping', index, 'into'),
        'A new table has no columns yet: give this file column a new column.')
    }
    return entry.column
  })
  const created = await createTable(deps, viewer, {
    name: input.name, columns: definitions,
    ...(input.description !== undefined ? { description: input.description } : {}),
    ...(input.projectId !== undefined ? { projectId: input.projectId } : {}),
  })
  return {
    tableId: created.table.id,
    columns: input.mapping.map((entry, index) => {
      const column = created.columns[index]
      if (!column) throw new Error('[team-data] a created table is missing a mapped column')
      return { source: entry.source, columnId: column.id }
    }),
  }
}

/** An existing table: columns matched by key, and the ones marked new added. */
const intoExistingTable = async (
  deps: TeamDataDeps, viewer: TableViewer, intoTable: string, mapping: readonly TableImportMappingEntry[],
  scan: SourceScan,
): Promise<{ tableId: string; columns: ImportMapping['columns'] }> => {
  const { maxRows } = deps.teamData.settings.limits
  const catalog = await inTeamDatabase(deps, viewer, 'read', (session) =>
    loadReadableTable(session, viewer, intoTable))
  if (!catalog.access.canEdit) throw notAvailable()
  if (catalog.table.rowCount + scan.rowCount > maxRows) {
    throw tooManyRows(scan.rowCount, maxRows, catalog.table.rowCount)
  }
  const byKey = new Map(catalog.columns.map((column) => [column.key, column.id]))
  const filled = new Set<string>()
  for (const [index, entry] of mapping.entries()) {
    if (isNew(entry)) continue
    if (!byKey.has(entry.into)) {
      throw refuse('unknown_column', pointer('mapping', index, 'into'), `This table has no column "${entry.into}".`,
        { alternatives: [...byKey.keys()] })
    }
    if (filled.has(entry.into)) {
      throw refuse('invalid_document', pointer('mapping', index, 'into'),
        `Two file columns fill "${entry.into}". Choose one.`)
    }
    filled.add(entry.into)
  }
  const columns: ImportMapping['columns'] = []
  for (const entry of mapping) {
    const columnId = isNew(entry)
      ? (await addColumn(deps, viewer, catalog.table.id, entry.column)).column.id
      : byKey.get(entry.into)
    if (!columnId) throw new Error('[team-data] a matched column lost its id')
    columns.push({ source: entry.source, columnId })
  }
  return { tableId: catalog.table.id, columns }
}

/**
 * Start an import with the reviewed mapping: into a new table (`name`) or an
 * existing one (`intoTable`). Answers the import, queued; the worker's
 * `team-data.import` job inserts the rows.
 */
export const startImport = async (
  deps: TeamDataDeps, viewer: TableViewer, input: StartImportInput,
): Promise<TableImport> => {
  const actor = jobActorOf(viewer, input)
  if ((input.name === undefined) === (input.intoTable === undefined)) {
    throw refuse('invalid_document', '', 'Name a new table, or the table to add the rows to, not both.')
  }
  const scan = await scanSource(input.source, input.sheet, deps.teamData.settings.limits,
    { sampleRows: 0, firstRowIsHeadings: input.firstRowIsHeadings ?? true })
  assertHeadings(scan, input.mapping)
  await ensureTeamDatabase(deps.teamData, viewer.teamId)
  const target = input.intoTable !== undefined
    ? await intoExistingTable(deps, viewer, input.intoTable, input.mapping, scan)
    : await intoNewTable(deps, viewer, input, scan)
  const at = nowOf(deps)
  const record = {
    id: randomUUID(), tableId: target.tableId, state: 'queued' as const,
    source: { ...input.source.reference, sheet: scan.sheet, firstRowIsHeadings: scan.firstRowIsHeadings },
    mapping: { columns: target.columns }, failure: null,
    rowsTotal: scan.rowCount, rowsDone: 0, rowsSkipped: 0, skipped: [],
    createdBy: tableActorRef(viewer.actor), createdAt: at,
  }
  const origin = input.origin ? captureActorAuthorityReference(input.origin) : null
  if (origin && input.origin) {
    origin.tenant.projectId = input.origin.tenant.projectId
    const { channelId, agentId, toolId } = input.origin.actionContext
    Object.assign(origin.actionContext, { channelId, agentId, toolId })
  }
  await inTeamDatabase(deps, viewer, 'write', ({ client }) => insertImport(client, record, actor, origin))
  try {
    await inTeamDatabase(deps, viewer, 'write', session => dispatchTableImports(deps, session, record.id))
  } catch {
    // The team already accepted the import. Its dispatcher retries with the captured actor.
    console.warn('[team-data.import] dispatch pending', { importId: record.id })
  }
  return importView({ ...record, updatedAt: at })
}
