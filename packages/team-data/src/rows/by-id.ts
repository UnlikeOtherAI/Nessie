import { randomUUID } from 'node:crypto'

import {
  TABLE_FIXED_LIMITS, type TableCellChange, type TableChangeKind, type TableRowOutcome, type TableWriteRowsRequest,
} from '@nessie/schemas'

import { pointer, refuse, tableRefusal } from '../catalog/refusal.js'
import {
  accepted, cellChanges, checkValues, inSavepoint, insertRow, readRowByUnique, readRowsForUpdate, refused,
  servedRow, tableRef, updateRow, type CheckedCell, type WriteContext,
} from './statements.js'

// The five modes that name their rows: insert, update, upsert, delete and
// restore. One outcome per row, in the order the call named them; a refused
// row costs that row only.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "Row writes"

export type ModeResult = {
  outcomes: TableRowOutcome[]
  /** Change in the table's live rows. */
  liveDelta: number
  kind: TableChangeKind
  cells: TableCellChange[]
}

type Limits = { maxRows: number }
type Request<M extends TableWriteRowsRequest['mode']> = Extract<TableWriteRowsRequest, { mode: M }>

const keepCells = (count: number) => count <= TABLE_FIXED_LIMITS.historyCellDetailRows

const unknownRow = (path: string) =>
  tableRefusal('unknown_row', path, 'There is no live row with this id in the table. Read the table again.')

const rowLimit = (maxRows: number) => tableRefusal('limit_rows', '',
  `A table holds at most ${maxRows.toLocaleString('en')} rows. Delete rows to add more.`)

export const insertRows = async (
  context: WriteContext, request: Request<'insert'>, limits: Limits,
): Promise<ModeResult> => {
  if (context.catalog.table.rowCount + request.rows.length > limits.maxRows) {
    const { code, path, message } = rowLimit(limits.maxRows)
    throw refuse(code, path, message)
  }
  const outcomes: TableRowOutcome[] = []
  const changes: TableCellChange[] = []
  for (const [index, row] of request.rows.entries()) {
    const id = row.id ?? randomUUID()
    const checked = checkValues(context.catalog, row.values, pointer('rows', index, 'values'), 'insert')
    if (!checked.ok) {
      outcomes.push(refused(row.id ?? null, checked.refusal))
      continue
    }
    const written = await inSavepoint(context, pointer('rows', index), () => insertRow(context, id, checked.cells))
    if (!written.ok) {
      outcomes.push(refused(row.id ?? null, written.refusal))
      continue
    }
    outcomes.push(accepted(id, written.value.version))
    changes.push(...cellChanges(id, checked.cells, null, written.value.after))
  }
  const count = outcomes.filter((outcome) => outcome.status === 'accepted').length
  return { outcomes, liveDelta: count, kind: 'rows.insert', cells: keepCells(count) ? changes : [] }
}

export const updateRows = async (
  context: WriteContext, request: Request<'update'>,
): Promise<ModeResult> => {
  const stored = await readRowsForUpdate(context, request.rows.map((row) => row.id))
  const outcomes: TableRowOutcome[] = []
  const changes: TableCellChange[] = []
  for (const [index, row] of request.rows.entries()) {
    const current = stored.get(row.id)
    if (!current || current.deleted) {
      outcomes.push(refused(row.id, unknownRow(pointer('rows', index, 'id'))))
      continue
    }
    if (row.ifVersion !== undefined && row.ifVersion !== current.version) {
      outcomes.push(refused(row.id, tableRefusal('version_conflict', pointer('rows', index, 'ifVersion'),
        'Someone changed this row since it was read. Here it is as it is now; apply the change again.'),
      servedRow(current)))
      continue
    }
    const checked = checkValues(context.catalog, row.values, pointer('rows', index, 'values'), 'update')
    if (!checked.ok) {
      outcomes.push(refused(row.id, checked.refusal))
      continue
    }
    const written = await inSavepoint(context, pointer('rows', index), () => updateRow(context, row.id, checked.cells))
    if (!written.ok) {
      outcomes.push(refused(row.id, written.refusal))
      continue
    }
    outcomes.push(accepted(row.id, written.value.version))
    changes.push(...cellChanges(row.id, checked.cells, current.values, written.value.after))
    current.version = written.value.version
    for (const [columnId, value] of written.value.after) {
      const column = context.catalog.columns.find((candidate) => candidate.id === columnId)
      if (column) current.values[column.key] = value
    }
  }
  const count = outcomes.filter((outcome) => outcome.status === 'accepted').length
  return { outcomes, liveDelta: 0, kind: 'rows.update', cells: keepCells(count) ? changes : [] }
}

/** A row whose `on` value matches a live row updates it; any other is inserted. */
export const upsertRows = async (
  context: WriteContext, request: Request<'upsert'>, limits: Limits,
): Promise<ModeResult> => {
  const on = context.catalog.columns.find((column) => column.key === request.on)
  if (!on || !on.unique) {
    throw refuse('upsert_needs_unique', pointer('on'),
      'An upsert matches rows on a column whose values must differ. Name one, or turn that on for the column.',
      { alternatives: context.catalog.columns.filter((column) => column.unique).map((column) => column.key) })
  }
  const outcomes: TableRowOutcome[] = []
  const changes: TableCellChange[] = []
  let live = context.catalog.table.rowCount
  let inserted = 0
  let updated = 0
  for (const [index, row] of request.rows.entries()) {
    const path = pointer('rows', index, 'values')
    const checked = checkValues(context.catalog, row.values, path, 'update')
    if (!checked.ok) {
      outcomes.push(refused(null, checked.refusal))
      continue
    }
    const match: CheckedCell | undefined = checked.cells.find((cell) => cell.column.id === on.id)
    if (!match || match.value === null) {
      outcomes.push(refused(null, tableRefusal('required_value', `${path}/${on.key}`,
        `An upsert needs a value in "${on.name}" to match rows on.`)))
      continue
    }
    const existing = await readRowByUnique(context, match)
    if (existing) {
      const written = await inSavepoint(context, pointer('rows', index),
        () => updateRow(context, existing.id, checked.cells))
      if (!written.ok) {
        outcomes.push(refused(existing.id, written.refusal))
        continue
      }
      updated += 1
      outcomes.push(accepted(existing.id, written.value.version))
      changes.push(...cellChanges(existing.id, checked.cells, existing.values, written.value.after))
      continue
    }
    const forInsert = checkValues(context.catalog, row.values, path, 'insert')
    if (!forInsert.ok) {
      outcomes.push(refused(null, forInsert.refusal))
      continue
    }
    if (live >= limits.maxRows) {
      outcomes.push(refused(null, rowLimit(limits.maxRows)))
      continue
    }
    const id = randomUUID()
    const written = await inSavepoint(context, pointer('rows', index), () => insertRow(context, id, forInsert.cells))
    if (!written.ok) {
      outcomes.push(refused(null, written.refusal))
      continue
    }
    live += 1
    inserted += 1
    outcomes.push(accepted(id, written.value.version))
    changes.push(...cellChanges(id, forInsert.cells, null, written.value.after))
  }
  return { outcomes, liveDelta: inserted, kind: updated > 0 ? 'rows.update' : 'rows.insert',
    cells: keepCells(inserted + updated) ? changes : [] }
}

/** To the bin: each row is stamped, not removed, and restorable for 30 days. */
export const deleteRows = async (
  context: WriteContext, request: Request<'delete'>,
): Promise<ModeResult> => {
  const result = await context.client.query<{ id: string; version: number }>(
    `UPDATE ${tableRef(context.catalog)} SET _deleted_at = $2, _deleted_by = $3, _version = _version + 1
      WHERE id = ANY($1::text[]) AND _deleted_at IS NULL RETURNING id, _version AS version`,
    [[...new Set(request.ids)], context.at, context.actor])
  const versions = new Map(result.rows.map((row) => [row.id, row.version]))
  const outcomes = request.ids.map((id, index) => {
    const version = versions.get(id)
    versions.delete(id)
    return version === undefined ? refused(id, unknownRow(pointer('ids', index))) : accepted(id, version)
  })
  return { outcomes, liveDelta: -result.rows.length, kind: 'rows.delete', cells: [] }
}

/** Back from the bin. A row that would repeat a unique value or leave a required cell empty is refused. */
export const restoreRows = async (
  context: WriteContext, request: Request<'restore'>, limits: Limits,
): Promise<ModeResult> => {
  const outcomes: TableRowOutcome[] = []
  let live = context.catalog.table.rowCount
  for (const [index, id] of request.ids.entries()) {
    if (live >= limits.maxRows) {
      outcomes.push(refused(id, rowLimit(limits.maxRows)))
      continue
    }
    const written = await inSavepoint(context, pointer('ids', index), async () =>
      (await context.client.query<{ version: number }>(
        `UPDATE ${tableRef(context.catalog)} SET _deleted_at = NULL, _deleted_by = NULL, _version = _version + 1,
          _updated_at = $2, _updated_by = $3 WHERE id = $1 AND _deleted_at IS NOT NULL RETURNING _version AS version`,
        [id, context.at, context.actor])).rows[0])
    if (!written.ok) {
      outcomes.push(refused(id, written.refusal))
      continue
    }
    if (!written.value) {
      outcomes.push(refused(id, tableRefusal('unknown_row', pointer('ids', index),
        'There is no deleted row with this id in the table.')))
      continue
    }
    live += 1
    outcomes.push(accepted(id, written.value.version))
  }
  return { outcomes, liveDelta: live - context.catalog.table.rowCount, kind: 'rows.restore', cells: [] }
}
