import { createReadStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Readable } from 'node:stream'

import type { TableCellValue, TableQuery, TableResultColumn } from '@nessie/schemas'

import { selectColumns, selectTables } from '../catalog/bookkeeping.js'
import { inTeamDatabase, loadReadableTable, nowOf, readableTables } from '../catalog/load.js'
import { compileQuery, type CompiledQuery, type RecordsPosition } from '../query/compile.js'
import { TableQueryRefusedError } from '../query/refusals.js'
import { decodeWire } from '../query/sql.js'
import { validateQuery } from '../query/validate.js'
import type { TableCatalog, TableViewer, TeamDataDeps, TeamDbSession } from '../types.js'
import { csvWriter, xlsxWriter, type ExportCell, type ExportWriter } from './export-writers.js'

// Export: run a query (the whole table when there is none) without the page
// limit, a page of rows at a time by the query's own keyset order, inside one
// read-only snapshot, and write CSV or Excel to a file on disk. The file is
// handed back as a stream; the database session is over before anyone reads
// it, so a slow download never holds a team connection.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "Export"

export type TableExportFormat = 'csv' | 'xlsx'

export type TableExportFile = {
  filename: string
  mime: string
  rows: number
  /** The file; its scratch directory is removed when the stream closes. */
  body: Readable
}

const MIME: Record<TableExportFormat, string> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}

/** Rows read per statement. Each page is one statement inside the 10-second limit. */
const PAGE_ROWS = 2_000
/** An aggregate's groups are bounded by its dimensions; this only lifts the page limit. */
const MAX_GROUPS = 1_000_000

type Row = Record<string, unknown>

const fileBase = (name: string): string =>
  (name.replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'table').slice(0, 120)

/** The query to export: the caller's without its cursor, or every live column in creation order. */
const exportQuery = (catalog: TableCatalog, query: unknown): unknown => {
  if (query === undefined) return { version: '0', mode: 'records', from: catalog.table.key, take: 1 }
  if (typeof query !== 'object' || query === null) return query
  const { cursor, ...rest } = query as Record<string, unknown>
  void cursor
  return rest
}

/** The other tables of the team this viewer reads, for a query's `inTable`. */
const otherTablesOf = async (session: TeamDbSession, viewer: TableViewer, tableId: string) => {
  const tables = await readableTables(viewer, await selectTables(session.client, { by: 'live' }))
  return Promise.all(tables.filter((table) => table.id !== tableId).map(async (table) =>
    ({ table, columns: await selectColumns(session.client, table.id) })))
}

/** An enum cell as its choice's label, so the file reads as the table does. */
const labelled = (catalog: TableCatalog, column: TableResultColumn) => {
  const source = catalog.columns.find((candidate) => candidate.id === column.columnId)
  const choices = source && 'choices' in source.options ? source.options.choices : []
  return (value: TableCellValue): TableCellValue => column.kind === 'enum' && typeof value === 'string'
    ? choices.find((choice) => choice.code === value)?.label ?? value : value
}

const cellsOf = (compiled: CompiledQuery, catalog: TableCatalog) => {
  const labels = compiled.outputs.map((output) => labelled(catalog, output.column))
  return (row: Row): ExportCell[] => compiled.outputs.map((output, index) => ({
    kind: output.kind, value: labels[index]!(decodeWire(output.kind, row[output.alias])),
  }))
}

/** Every page of a records query, after the last row of the one before. */
const writeRecords = async (
  session: TeamDbSession, query: Extract<TableQuery, { mode: 'records' }>, catalog: TableCatalog,
  context: { anchor: Date; otherTables: readonly TableCatalog[] }, writer: ExportWriter,
): Promise<number> => {
  let after: RecordsPosition | undefined
  let rows = 0
  let headed = false
  for (;;) {
    const compiled = compileQuery({ ...query, take: PAGE_ROWS }, catalog,
      { anchor: context.anchor, timeZone: 'UTC', otherTables: context.otherTables, ...(after ? { after } : {}) })
    if (!headed) {
      await writer.header(compiled.outputs.map((output) => output.column.name))
      headed = true
    }
    const result = await session.client.query<Row>({ text: compiled.text, values: compiled.values })
    const page = result.rows.filter((row) => row._id !== null && row._id !== undefined).slice(0, PAGE_ROWS)
    const cells = cellsOf(compiled, catalog)
    for (const row of page) await writer.row(cells(row))
    rows += page.length
    const last = page.at(-1)
    if (page.length < PAGE_ROWS || !last) return rows
    after = { id: String(last._id), values: compiled.orderKinds.map((_, index) => {
      const value = last[`_k${index}`]
      return value === null || value === undefined ? null : String(value)
    }) }
  }
}

const writeAggregate = async (
  session: TeamDbSession, query: Extract<TableQuery, { mode: 'aggregate' }>, catalog: TableCatalog,
  context: { anchor: Date; otherTables: readonly TableCatalog[] }, writer: ExportWriter,
): Promise<number> => {
  const compiled = compileQuery({ ...query, take: MAX_GROUPS }, catalog,
    { anchor: context.anchor, timeZone: 'UTC', otherTables: context.otherTables })
  await writer.header(compiled.outputs.map((output) => output.column.name))
  const result = await session.client.query<Row>({ text: compiled.text, values: compiled.values })
  const cells = cellsOf(compiled, catalog)
  for (const row of result.rows) await writer.row(cells(row))
  return result.rows.length
}

/**
 * A table, or every row a query matches (or every group it makes), as a CSV
 * or Excel file. A query that breaks a rule throws `TableQueryRefusedError`;
 * a table the viewer may not read is `not_available`.
 */
export const exportTable = async (
  deps: TeamDataDeps, viewer: TableViewer, input: { table: string; query?: unknown; format: TableExportFormat },
): Promise<TableExportFile> => {
  const directory = await mkdtemp(join(tmpdir(), 'nessie-table-export-'))
  const path = join(directory, `export.${input.format}`)
  try {
    const written = await inTeamDatabase(deps, viewer, 'read', async (session) => {
      // One snapshot for every page, so rows written meanwhile neither appear twice nor half.
      await session.client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
      const loaded = await loadReadableTable(session, viewer, input.table)
      const catalog: TableCatalog = { table: loaded.table, columns: loaded.columns }
      const otherTables = input.query === undefined ? [] : await otherTablesOf(session, viewer, catalog.table.id)
      const validation = validateQuery(exportQuery(catalog, input.query), catalog, otherTables)
      if (!validation.ok) throw new TableQueryRefusedError(validation.refusals)
      const writer = input.format === 'csv' ? csvWriter(path) : xlsxWriter(path, catalog.table.name)
      const context = { anchor: nowOf(deps), otherTables }
      try {
        const query = validation.query
        const rows = query.mode === 'records'
          ? await writeRecords(session, query, catalog, context, writer)
          : await writeAggregate(session, query, catalog, context, writer)
        await writer.end()
        return { rows, name: catalog.table.name }
      } catch (error) {
        writer.abort()
        throw error
      }
    })
    const body = createReadStream(path)
    body.once('close', () => { void rm(directory, { recursive: true, force: true }) })
    return { filename: `${fileBase(written.name)}.${input.format}`, mime: MIME[input.format], rows: written.rows, body }
  } catch (error) {
    await rm(directory, { recursive: true, force: true })
    throw error
  }
}
