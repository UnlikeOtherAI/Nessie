import type {
  TableCellChange, TableCellValue, TableRefusal, TableRow, TableRowOutcome, TableRowValues,
} from '@nessie/schemas'

import { columnOfConstraint } from '../catalog/ddl.js'
import { tableRefusal } from '../catalog/refusal.js'
import { quoteIdent, quoteTdTable } from '../identifiers.js'
import type { TableCatalog, TableCatalogColumn, TeamDbClient } from '../types.js'
import { castParam, cellFromDb, rowValues, selectCell } from './cells.js'
import { checkCell } from './values.js'

// The statements one row write is made of, shared by every mode. Identifiers
// are physical names from the catalog; every value is a bound parameter.

/** One checked cell: the column and the parameter it is written with. */
export type CheckedCell = { column: TableCatalogColumn; value: string | number | boolean | null }

export type WriteContext = {
  client: TeamDbClient
  catalog: TableCatalog
  /** `user:<id>`, `agent:<id>` or `system`. */
  actor: string
  at: Date
}

export const tableRef = (catalog: TableCatalog): string => quoteTdTable(catalog.table.physical)

/**
 * The cells a row sets, checked against the live columns. An insert also
 * needs every required column; an update names only what it changes.
 */
export const checkValues = (
  catalog: TableCatalog, values: TableRowValues, path: string, mode: 'insert' | 'update',
): { ok: true; cells: CheckedCell[] } | { ok: false; refusal: TableRefusal } => {
  const byKey = new Map(catalog.columns.map((column) => [column.key, column]))
  const cells: CheckedCell[] = []
  for (const [key, value] of Object.entries(values)) {
    const column = byKey.get(key)
    if (!column) {
      return { ok: false, refusal: tableRefusal('unknown_column', `${path}/${key}`,
        `This table has no column "${key}".`, { alternatives: [...byKey.keys()] }) }
    }
    const check = checkCell(column, value, `${path}/${key}`)
    if (!check.ok) return { ok: false, refusal: check.refusal }
    cells.push({ column, value: check.value })
  }
  if (mode === 'insert') {
    const missing = catalog.columns.find((column) => column.required && !(column.key in values))
    if (missing) {
      return { ok: false, refusal: tableRefusal('required_value', `${path}/${missing.key}`,
        `"${missing.name}" needs a value in every row.`) }
    }
  }
  return { ok: true, cells }
}

/** A refusal for a constraint the database enforced, or null when the error is not one. */
export const constraintRefusal = (error: unknown, catalog: TableCatalog, path: string): TableRefusal | null => {
  if (typeof error !== 'object' || error === null) return null
  const { code, constraint } = error as { code?: string; constraint?: string }
  const physical = columnOfConstraint(constraint)
  const column = catalog.columns.find((candidate) => candidate.physical === physical)
  if (code === '23505' && column) {
    return tableRefusal('duplicate_value', `${path}/values/${column.key}`,
      `Another row already has this value in "${column.name}", whose values must differ.`)
  }
  if (code === '23505' && constraint?.endsWith('_pkey')) {
    return tableRefusal('duplicate_value', `${path}/id`, 'A row with this id is already in the table.')
  }
  if (code === '23514' && column) {
    return tableRefusal('required_value', `${path}/values/${column.key}`, `"${column.name}" needs a value in every row.`)
  }
  return null
}

/**
 * Run one row's statement inside a savepoint, so a constraint the database
 * refuses costs that row only. Any other error ends the whole call.
 */
export const inSavepoint = async <T>(
  context: WriteContext, path: string, fn: () => Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false; refusal: TableRefusal }> => {
  await context.client.query('SAVEPOINT team_data_row')
  try {
    const value = await fn()
    await context.client.query('RELEASE SAVEPOINT team_data_row')
    return { ok: true, value }
  } catch (error) {
    await context.client.query('ROLLBACK TO SAVEPOINT team_data_row')
    const refusal = constraintRefusal(error, context.catalog, path)
    if (!refusal) throw error
    return { ok: false, refusal }
  }
}

/** A row as read for a write: its version, whether it is deleted, and every live column's value. */
export type StoredRow = {
  id: string; version: number; deleted: boolean; values: Record<string, TableCellValue>
  /** Who last changed the row: `user:<id>`, `agent:<id>` or `system`. */
  updatedBy: string
}

const rowSelect = (catalog: TableCatalog): string =>
  ['id', '_version', '_deleted_at', '_updated_by', ...catalog.columns.map(selectCell)].join(', ')

const storedRow = (catalog: TableCatalog, record: Record<string, unknown>): StoredRow => ({
  id: String(record.id),
  version: Number(record._version),
  deleted: record._deleted_at !== null,
  values: rowValues(catalog.columns, record),
  updatedBy: String(record._updated_by),
})

/** Rows by id, locked for the rest of the transaction. Ids that are not there are absent from the map. */
export const readRowsForUpdate = async (
  context: WriteContext, ids: readonly string[],
): Promise<Map<string, StoredRow>> => {
  const result = await context.client.query<Record<string, unknown>>(
    `SELECT ${rowSelect(context.catalog)} FROM ${tableRef(context.catalog)} WHERE id = ANY($1::text[]) FOR UPDATE`,
    [[...new Set(ids)]])
  return new Map(result.rows.map((record) => [String(record.id), storedRow(context.catalog, record)]))
}

/** The live row holding `value` in a unique column, locked. */
export const readRowByUnique = async (
  context: WriteContext, cell: CheckedCell,
): Promise<StoredRow | null> => {
  const result = await context.client.query<Record<string, unknown>>(
    `SELECT ${rowSelect(context.catalog)} FROM ${tableRef(context.catalog)}
      WHERE ${quoteIdent(cell.column.physical)} = ${castParam(1, cell.column.kind)} AND _deleted_at IS NULL
      FOR UPDATE`, [cell.value])
  const record = result.rows[0]
  return record ? storedRow(context.catalog, record) : null
}

/**
 * A row as served, with who last changed it in `updated_by`, the reserved
 * field a query reads the same way. A refused version answers this, so the
 * caller can say who changed the row first.
 */
export const servedRow = (row: StoredRow): TableRow => ({
  id: row.id, version: row.version, values: { ...row.values, updated_by: row.updatedBy },
})

const returning = (cells: readonly CheckedCell[]): string =>
  ['_version', ...cells.map((cell) => selectCell(cell.column))].join(', ')

const afterValues = (cells: readonly CheckedCell[], record: Record<string, unknown>): Map<string, TableCellValue> =>
  new Map(cells.map((cell) => [cell.column.id, cellFromDb(cell.column.kind, record[cell.column.physical])]))

/** Insert one row; answers its version and the stored value of each cell it set. */
export const insertRow = async (
  context: WriteContext, id: string, cells: readonly CheckedCell[],
): Promise<{ version: number; after: Map<string, TableCellValue> }> => {
  const names = ['id', '_created_at', '_created_by', '_updated_at', '_updated_by',
    ...cells.map((cell) => quoteIdent(cell.column.physical))]
  const params = ['$1', '$2', '$3', '$2', '$3', ...cells.map((cell, index) => castParam(index + 4, cell.column.kind))]
  const result = await context.client.query<Record<string, unknown>>(
    `INSERT INTO ${tableRef(context.catalog)} (${names.join(', ')}) VALUES (${params.join(', ')})
      RETURNING ${returning(cells)}`,
    [id, context.at, context.actor, ...cells.map((cell) => cell.value)])
  const record = result.rows[0] ?? {}
  return { version: Number(record._version), after: afterValues(cells, record) }
}

/** Change one row's cells and bump its version. */
export const updateRow = async (
  context: WriteContext, id: string, cells: readonly CheckedCell[],
): Promise<{ version: number; after: Map<string, TableCellValue> }> => {
  const sets = ['_version = _version + 1', '_updated_at = $2', '_updated_by = $3',
    ...cells.map((cell, index) => `${quoteIdent(cell.column.physical)} = ${castParam(index + 4, cell.column.kind)}`)]
  const result = await context.client.query<Record<string, unknown>>(
    `UPDATE ${tableRef(context.catalog)} SET ${sets.join(', ')} WHERE id = $1 RETURNING ${returning(cells)}`,
    [id, context.at, context.actor, ...cells.map((cell) => cell.value)])
  const record = result.rows[0] ?? {}
  return { version: Number(record._version), after: afterValues(cells, record) }
}

/** The cells a write changed, before and after, for the history of a change of up to 20 rows. */
export const cellChanges = (
  rowId: string, cells: readonly CheckedCell[], before: Record<string, TableCellValue> | null,
  after: Map<string, TableCellValue>,
): TableCellChange[] => cells.flatMap((cell) => {
  const was = before ? before[cell.column.key] ?? null : null
  const now = after.get(cell.column.id) ?? null
  return was === now ? [] : [{ rowId, columnId: cell.column.id, before: was, after: now }]
})

export const accepted = (id: string, version: number): TableRowOutcome =>
  ({ id, status: 'accepted', version, error: null })

export const refused = (id: string | null, error: TableRefusal, current?: TableRow): TableRowOutcome =>
  ({ id, status: 'refused', version: current?.version ?? null, error, ...(current ? { current } : {}) })
