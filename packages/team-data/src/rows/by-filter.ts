import {
  TABLE_FIXED_LIMITS, type TableCellChange, type TableCellValue, type TablePredicate, type TableWriteRowsRequest,
} from '@nessie/schemas'

import { TeamDataRefusalError } from '../errors.js'
import { pointer, refuse } from '../catalog/refusal.js'
import { quoteIdent } from '../identifiers.js'
import { compileFilter } from '../query/compile-predicate.js'
import { TableQueryRefusedError } from '../query/refusals.js'
import { validatePredicate } from '../query/validate.js'
import type { TableCatalog } from '../types.js'
import { castParam, rowValues, selectCell } from './cells.js'
import { checkValues, constraintRefusal, tableRef, type WriteContext } from './statements.js'

// The two writes that act on every row a filter matches, in one statement:
// `updateWhere` and `deleteWhere`. The caller counts first and says so in
// `expectedCount`; a different count refuses and answers the real one. This
// is what stops an agent emptying a table with a filter it got wrong. The
// filter goes through the one validator and the one compiler the queries
// use, so a count made with `table_query` matches exactly what is written.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "Row writes"

/**
 * What the filter is read against besides the table: the zone relative time
 * reads in, and the other tables of the team the caller may read, which
 * `inTable` and `notInTable` look into. The anchor is the write's own instant.
 */
export type FilterScope = {
  /** An IANA zone: the team's when it has one, `UTC` otherwise. */
  timeZone: string
  otherTables: readonly TableCatalog[]
}

type Request<M extends 'updateWhere' | 'deleteWhere'> = Extract<TableWriteRowsRequest, { mode: M }>

export type FilterResult = {
  changed: number
  liveDelta: number
  rowIds: string[]
  cells: TableCellChange[]
}

/** The alias the compiled filter is written over; every statement below names the table by it. */
const ALIAS = 'r'
const LIVE = `"${ALIAS}"."_deleted_at" IS NULL`

type CompiledWhere = { text: string; values: unknown[] }

/**
 * The filter and its search as SQL. An unknown field, an operator that does
 * not suit the column, or a lookup into a table the caller may not read is
 * refused at its pointer under `/where`, before any SQL exists.
 */
const compileWhere = (
  context: WriteContext, filter: { where: TablePredicate; search?: string }, scope: FilterScope,
): CompiledWhere => {
  const refusals = validatePredicate(filter.where, context.catalog, scope.otherTables)
  if (refusals.length > 0) throw new TableQueryRefusedError(refusals)
  return compileFilter(filter, context.catalog, {
    anchor: context.at, timeZone: scope.timeZone, otherTables: scope.otherTables, alias: ALIAS, firstParameter: 1,
  })
}

const aliased = (catalog: TableCatalog): string => `${tableRef(catalog)} AS "${ALIAS}"`

/** Count what the filter matches and hold the caller to its own count. */
const assertCount = async (context: WriteContext, where: CompiledWhere, expectedCount: number): Promise<number> => {
  const count = Number((await context.client.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM ${aliased(context.catalog)} WHERE ${LIVE} AND (${where.text})`,
    where.values)).rows[0]?.n ?? 0)
  if (count > TABLE_FIXED_LIMITS.maxRowsPerFilterWrite) {
    throw refuse('limit_filter_rows', pointer('where'),
      `This filter matches ${count} rows; a change by filter reaches at most 50,000. Narrow the filter.`,
      { count })
  }
  if (count !== expectedCount) {
    throw refuse('count_mismatch', pointer('expectedCount'),
      `The filter matches ${count} rows, not ${expectedCount}. Check the filter, then send the count it matches.`,
      { count })
  }
  return count
}

/** The live rows the filter matches, when there are few enough to keep their cells in the history. */
const smallMatch = async (
  context: WriteContext, where: CompiledWhere, count: number,
): Promise<Array<{ id: string; values: Record<string, TableCellValue> }>> => {
  if (count > TABLE_FIXED_LIMITS.historyCellDetailRows) return []
  const cells = context.catalog.columns.map((column) => `"${ALIAS}".${selectCell(column)}`)
  const result = await context.client.query<Record<string, unknown>>(
    `SELECT ${[`"${ALIAS}"."id"`, ...cells].join(', ')} FROM ${aliased(context.catalog)}
      WHERE ${LIVE} AND (${where.text}) ORDER BY "${ALIAS}"."_seq"`, where.values)
  return result.rows.map((record) => ({ id: String(record.id), values: rowValues(context.catalog.columns, record) }))
}

const asRefusal = (error: unknown, catalog: TableCatalog): unknown => {
  const refusal = constraintRefusal(error, catalog, pointer('set'))
  return refusal ? new TeamDataRefusalError({ ...refusal, path: refusal.path.replace('/set/values/', '/set/') }) : error
}

export const updateWhere = async (
  context: WriteContext, request: Request<'updateWhere'>, scope: FilterScope,
): Promise<FilterResult> => {
  const checked = checkValues(context.catalog, request.set, pointer('set'), 'update')
  if (!checked.ok) throw new TeamDataRefusalError(checked.refusal)
  const where = compileWhere(context, request, scope)
  const count = await assertCount(context, where, request.expectedCount)
  const before = await smallMatch(context, where, count)
  if (count === 0 || checked.cells.length === 0) return { changed: 0, liveDelta: 0, rowIds: [], cells: [] }
  const base = where.values.length
  const sets = ['_version = _version + 1', `_updated_at = $${base + 1}`, `_updated_by = $${base + 2}`,
    ...checked.cells.map((cell, index) => `${quoteIdent(cell.column.physical)} = ${castParam(base + 3 + index,
      cell.column.kind)}`)]
  try {
    await context.client.query(
      `UPDATE ${aliased(context.catalog)} SET ${sets.join(', ')} WHERE ${LIVE} AND (${where.text})`,
      [...where.values, context.at, context.actor, ...checked.cells.map((cell) => cell.value)])
  } catch (error) {
    throw asRefusal(error, context.catalog)
  }
  const after = await context.client.query<Record<string, unknown>>(
    `SELECT id, ${checked.cells.map((cell) => selectCell(cell.column)).join(', ')} FROM ${tableRef(context.catalog)}
      WHERE id = ANY($1::text[])`, [before.map((row) => row.id)])
  const afterById = new Map(after.rows.map((record) => [String(record.id), rowValues(
    checked.cells.map((cell) => cell.column), record)]))
  const cells = before.flatMap((row) => checked.cells.flatMap((cell) => {
    const was = row.values[cell.column.key] ?? null
    const now = afterById.get(row.id)?.[cell.column.key] ?? null
    return was === now ? [] : [{ rowId: row.id, columnId: cell.column.id, before: was, after: now }]
  }))
  return { changed: count, liveDelta: 0, rowIds: before.map((row) => row.id), cells }
}

export const deleteWhere = async (
  context: WriteContext, request: Request<'deleteWhere'>, scope: FilterScope,
): Promise<FilterResult> => {
  const where = compileWhere(context, request, scope)
  const count = await assertCount(context, where, request.expectedCount)
  const before = await smallMatch(context, where, count)
  if (count === 0) return { changed: 0, liveDelta: 0, rowIds: [], cells: [] }
  const base = where.values.length
  await context.client.query(
    `UPDATE ${aliased(context.catalog)} SET _deleted_at = $${base + 1}, _deleted_by = $${base + 2},
      _version = _version + 1 WHERE ${LIVE} AND (${where.text})`,
    [...where.values, context.at, context.actor])
  return { changed: count, liveDelta: -count, rowIds: before.map((row) => row.id), cells: [] }
}
