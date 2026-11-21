import {
  TeamDataImportJobActorSchema, AuthorizedActionContextSchema, type AuthorizedActionContext,
  TableImportSchema, TableImportSkippedRowSchema, TableImportSourceSummarySchema, TableImportStateSchema,
  TableRefusalSchema, type TeamDataImportJobActor,
  type TableImport, type TableImportSkippedRow, type TableImportState, type TableRefusal,
} from '@nessie/schemas'

import type { TeamDbClient } from '../types.js'
import type { TableImportSourceReference } from './source.js'

// `td.imports`: one row per import, in the team's own database. The row is
// the job's whole state, so whichever worker picks the job up reads where it
// stands from here. docs/plans/2026-11-17-team-databases/storage.md

/** Which file column fills which table column. */
export type ImportMapping = {
  columns: { source: number; columnId: string }[]
}

/** The file, its sheet, and whether its first row is the headings, so every worker reads it the same way. */
export type ImportSource = TableImportSourceReference & { sheet: string | null; firstRowIsHeadings: boolean }

export type TableImportExecution = {
  actor: TeamDataImportJobActor
  origin: AuthorizedActionContext | null
  projectId: string | null
}

export type ImportRecord = {
  execution?: TableImportExecution | null
  id: string
  tableId: string
  state: TableImportState
  source: ImportSource
  mapping: ImportMapping
  /** Why a failed import stopped: `td.imports.failure` since format 2. */
  failure: TableRefusal | null
  rowsTotal: number
  rowsDone: number
  rowsSkipped: number
  skipped: TableImportSkippedRow[]
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

type ImportDbRow = {
  execution_actor: TableImportExecution | null
  id: string; table_id: string; state: string; source: unknown; mapping: unknown; failure: unknown
  rows_total: number | null
  rows_done: number; rows_skipped: number; skipped: unknown; created_by: string; created_at: Date; updated_at: Date
}

const COLUMNS = `execution_actor, id, table_id, state, source, mapping, failure, rows_total, rows_done, rows_skipped, skipped,
  created_by, created_at, updated_at`

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const corrupt = (field: string): Error => new Error(`[team-data] an import row has an unreadable ${field}`)

const stringOrNull = (value: unknown, field: string): string | null => {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') throw corrupt(field)
  return value
}

const readSource = (value: unknown): ImportSource => {
  if (typeof value !== 'object' || value === null) throw corrupt('source')
  const raw = value as Record<string, unknown>
  const summary = TableImportSourceSummarySchema.parse({
    kind: raw.kind, id: raw.id, name: raw.name, format: raw.format,
  })
  const attachmentId = stringOrNull(raw.attachmentId, 'source')
  if (attachmentId === null || !UUID.test(attachmentId)) throw corrupt('source')
  // An import recorded before the heading-row switch read its first row as the headings.
  const firstRowIsHeadings = raw.firstRowIsHeadings ?? true
  if (typeof firstRowIsHeadings !== 'boolean') throw corrupt('source')
  return { ...summary, attachmentId, versionId: stringOrNull(raw.versionId, 'source'),
    sheet: stringOrNull(raw.sheet, 'source'), firstRowIsHeadings }
}

const readMapping = (value: unknown): ImportMapping => {
  if (typeof value !== 'object' || value === null) throw corrupt('mapping')
  const raw = value as { columns?: unknown }
  if (!Array.isArray(raw.columns)) throw corrupt('mapping')
  const columns = raw.columns.map((entry: unknown) => {
    const { source, columnId } = (entry ?? {}) as { source?: unknown; columnId?: unknown }
    if (typeof source !== 'number' || !Number.isInteger(source) || typeof columnId !== 'string') {
      throw corrupt('mapping')
    }
    return { source, columnId }
  })
  return { columns }
}

const refusalOrNull = (value: unknown): TableRefusal | null =>
  value === null || value === undefined ? null : TableRefusalSchema.parse(value)

/**
 * The failure column, or for an import that failed while its database was at
 * format 1, the reason it kept inside `mapping` then.
 */
const readFailure = (row: ImportDbRow): TableRefusal | null =>
  refusalOrNull(row.failure) ?? refusalOrNull((row.mapping as { failure?: unknown } | null)?.failure)

const toRecord = (row: ImportDbRow): ImportRecord => ({
  execution: row.execution_actor && { actor: TeamDataImportJobActorSchema.parse(row.execution_actor.actor),
    origin: AuthorizedActionContextSchema.nullable().parse(row.execution_actor.origin),
    projectId: row.execution_actor.projectId },
  id: row.id,
  tableId: row.table_id,
  state: TableImportStateSchema.parse(row.state),
  source: readSource(row.source),
  mapping: readMapping(row.mapping),
  failure: readFailure(row),
  rowsTotal: row.rows_total ?? 0,
  rowsDone: row.rows_done,
  rowsSkipped: row.rows_skipped,
  skipped: TableImportSkippedRowSchema.array().parse(row.skipped),
  createdBy: row.created_by,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

/** An import by id, locked to the end of the transaction when asked; null when there is none. */
export const selectImport = async (
  client: TeamDbClient, importId: string, options: { lock?: boolean } = {},
): Promise<ImportRecord | null> => {
  if (!UUID.test(importId)) return null
  const result = await client.query<ImportDbRow>(
    `SELECT ${COLUMNS} FROM td.imports WHERE id = $1${options.lock ? ' FOR UPDATE' : ''}`, [importId])
  const row = result.rows[0]
  return row ? toRecord(row) : null
}

export const insertImport = async (
  client: TeamDbClient, record: Omit<ImportRecord, 'updatedAt'>, actor: TeamDataImportJobActor,
  origin: AuthorizedActionContext | null,
): Promise<void> => {
  await client.query(
    `INSERT INTO td.imports (id, table_id, state, source, mapping, rows_total, rows_done, rows_skipped, skipped,
      created_at, created_by, updated_at, dispatch_actor, execution_actor)
      VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7, $8, $9::jsonb, $10, $11, $10, $12::jsonb,
        $13::jsonb || jsonb_build_object('projectId', (SELECT project_id FROM td.tables WHERE id = $2::uuid)))`,
    [record.id, record.tableId, record.state, JSON.stringify(record.source), JSON.stringify(record.mapping),
      record.rowsTotal, record.rowsDone, record.rowsSkipped, JSON.stringify(record.skipped), record.createdAt,
      record.createdBy, JSON.stringify(actor), JSON.stringify({ actor, origin })])
}

/** After a batch: how far the import is, and the rows it skipped so far. */
export const recordProgress = async (client: TeamDbClient, record: ImportRecord, at: Date): Promise<void> => {
  await client.query(
    `UPDATE td.imports SET state = $2, rows_done = $3, rows_skipped = $4, skipped = $5::jsonb, failure = $6::jsonb,
      updated_at = $7 WHERE id = $1`,
    [record.id, record.state, record.rowsDone, record.rowsSkipped, JSON.stringify(record.skipped),
      record.failure === null ? null : JSON.stringify(record.failure), at])
}

/** An import as the wire serves it. */
export const importView = (record: ImportRecord): TableImport => TableImportSchema.parse({
  id: record.id,
  state: record.state,
  tableId: record.tableId,
  source: { kind: record.source.kind, id: record.source.id, name: record.source.name, format: record.source.format,
    sheet: record.source.sheet, firstRowIsHeadings: record.source.firstRowIsHeadings },
  rowsTotal: record.rowsTotal,
  rowsDone: record.rowsDone,
  rowsSkipped: record.rowsSkipped,
  skipped: record.skipped,
  failure: record.failure,
  createdAt: record.createdAt.toISOString(),
  updatedAt: record.updatedAt.toISOString(),
})
