import { TableColumnSchema, TableSummarySchema, type TableColumnKind } from '@nessie/schemas'

import type { TableCatalog, TableCatalogColumn, TeamDbClient } from '../types.js'

// Reading `td.tables` and `td.columns` into the wire shapes. Every statement
// here is constant text; ids and keys are bound parameters.

/** A table as `td.tables` holds it, with its physical name. */
export type CatalogTable = TableCatalog['table']

type TableRecord = {
  id: string
  key: string
  name: string
  description: string
  project_id: string | null
  physical: string
  row_count: string
  schema_version: number
  created_at: Date
  created_by: string
  updated_at: Date
  updated_by: string
  deleted_at: Date | null
  deleted_by: string | null
  column_count: string
}

type ColumnRecord = {
  id: string
  table_id: string
  key: string
  name: string
  description: string
  kind: TableColumnKind
  options: unknown
  required: boolean
  is_unique: boolean
  position: number
  physical: string
  created_at: Date
  created_by: string
  removed_at: Date | null
  removed_by: string | null
}

const iso = (value: Date): string => value.toISOString()

const TABLE_COLUMNS = `t.id, t.key, t.name, t.description, t.project_id, t.physical, t.row_count::text AS row_count,
  t.schema_version, t.created_at, t.created_by, t.updated_at, t.updated_by, t.deleted_at, t.deleted_by,
  (SELECT count(*) FROM td.columns c WHERE c.table_id = t.id AND c.removed_at IS NULL)::text AS column_count`

const COLUMN_COLUMNS = `id, table_id, key, name, description, kind, options, required, is_unique, position, physical,
  created_at, created_by, removed_at, removed_by`

const toTable = (row: TableRecord): CatalogTable => ({
  ...TableSummarySchema.parse({
    id: row.id,
    key: row.key,
    name: row.name,
    description: row.description,
    projectId: row.project_id,
    rowCount: Number(row.row_count),
    columnCount: Number(row.column_count),
    schemaVersion: row.schema_version,
    createdAt: iso(row.created_at),
    createdBy: row.created_by,
    updatedAt: iso(row.updated_at),
    updatedBy: row.updated_by,
    deletedAt: row.deleted_at ? iso(row.deleted_at) : null,
    deletedBy: row.deleted_by,
  }),
  physical: row.physical,
})

const toColumn = (row: ColumnRecord): TableCatalogColumn => ({
  ...TableColumnSchema.parse({
    id: row.id,
    key: row.key,
    name: row.name,
    description: row.description,
    kind: row.kind,
    options: row.options,
    required: row.required,
    unique: row.is_unique,
    position: row.position,
    createdAt: iso(row.created_at),
    createdBy: row.created_by,
    removedAt: row.removed_at ? iso(row.removed_at) : null,
    removedBy: row.removed_by,
  }),
  physical: row.physical,
})

export type TableFilter =
  | { by: 'id'; id: string }
  | { by: 'key'; key: string }
  | { by: 'live' }
  | { by: 'deleted' }

/** Tables by id, by live key, every live one, or every deleted one, oldest first. */
export const selectTables = async (client: TeamDbClient, filter: TableFilter): Promise<CatalogTable[]> => {
  const where = {
    id: 't.id = $1',
    key: 't.key = $1 AND t.deleted_at IS NULL',
    live: 't.deleted_at IS NULL',
    deleted: 't.deleted_at IS NOT NULL',
  }[filter.by]
  const values = filter.by === 'id' ? [filter.id] : filter.by === 'key' ? [filter.key] : []
  const result = await client.query<TableRecord>(
    `SELECT ${TABLE_COLUMNS} FROM td.tables t WHERE ${where} ORDER BY t.created_at, t.id`, values)
  return result.rows.map(toTable)
}

/** A table's live columns in their order, or its removed ones, most recently removed first. */
export const selectColumns = async (
  client: TeamDbClient, tableId: string, which: 'live' | 'removed' | 'all' = 'live',
): Promise<TableCatalogColumn[]> => {
  const where = { live: 'AND removed_at IS NULL', removed: 'AND removed_at IS NOT NULL', all: '' }[which]
  const order = which === 'removed' ? 'removed_at DESC, id' : 'position, id'
  const result = await client.query<ColumnRecord>(
    `SELECT ${COLUMN_COLUMNS} FROM td.columns WHERE table_id = $1 ${where} ORDER BY ${order}`, [tableId])
  return result.rows.map(toColumn)
}

/** Live table keys, for making a new one unique. */
export const liveTableKeys = async (client: TeamDbClient): Promise<Set<string>> => {
  const result = await client.query<{ key: string }>('SELECT key FROM td.tables WHERE deleted_at IS NULL')
  return new Set(result.rows.map((row) => row.key))
}

/**
 * Serialise every change to the set of tables (create, rename, restore), so
 * two of them cannot pick the same key. Held to the end of the transaction.
 */
export const lockTableSet = async (client: TeamDbClient): Promise<void> => {
  await client.query('SELECT pg_advisory_xact_lock(hashtext(\'td.tables\'))')
}

/** Serialise column changes and row writes on one table, to the end of the transaction. */
export const lockTableRow = async (client: TeamDbClient, tableId: string): Promise<void> => {
  await client.query('SELECT 1 FROM td.tables WHERE id = $1 FOR UPDATE', [tableId])
}

/** Bump `schema_version` and the table's last change, after a column change. */
export const touchTable = async (
  client: TeamDbClient, tableId: string, actor: string, at: Date, options: { schema: boolean },
): Promise<void> => {
  await client.query(
    `UPDATE td.tables SET updated_at = $2, updated_by = $3${options.schema ? ', schema_version = schema_version + 1' : ''}
      WHERE id = $1`, [tableId, at, actor])
}
