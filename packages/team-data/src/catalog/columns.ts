import type {
  TableColumn, TableColumnDefinition, TableColumnKind, TableColumnOptions, TableColumnUpdate, TableTypeChangePreview,
} from '@nessie/schemas'

import { assertTeamDatabaseHasRoom } from '../connections/index.js'
import { isTeamDataRefusal } from '../errors.js'
import { appendTableChange, changedFields } from '../history/log.js'
import { tableActorRef, type TableCatalog, type TableViewer, type TeamDataDeps, type TeamDbSession } from '../types.js'
import { lockTableRow, selectColumns, touchTable } from './bookkeeping.js'
import { assertChoicesUnused, assertNoEmptyCells, assertNoRepeats } from './column-checks.js'
import { applyTypeChange, optionsFor, previewTypeChange } from './column-type.js'
import { insertColumn, resolveColumnKey } from './column-write.js'
import { syncColumnConstraints } from './ddl.js'
import { inTeamDatabase, loadReadableTable, nowOf } from './load.js'
import { uniqueKey } from './names.js'
import { notAvailable, pointer, refuse } from './refusal.js'
import { publicColumn, type TableChangeResult } from './tables.js'

// Columns: add, change (with the type-change preview), remove, restore and
// reorder. Renames and descriptions are bookkeeping only; physical names
// never change. Each change and its DDL commit together.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "Column changes"

type ColumnResult = TableChangeResult<{ column: TableColumn }>

/** The table, readable by the viewer, locked against concurrent column changes and row writes. */
const lockedTable = async (
  session: TeamDbSession, viewer: TableViewer, tableKeyOrId: string,
): Promise<TableCatalog> => {
  const { table } = await loadReadableTable(session, viewer, tableKeyOrId)
  await lockTableRow(session.client, table.id)
  return loadReadableTable(session, viewer, table.id)
}

const assertColumnRoom = (deps: TeamDataDeps, liveColumns: number): void => {
  const { maxColumns } = deps.teamData.settings.limits
  if (liveColumns >= maxColumns) {
    throw refuse('limit_columns', '', `A table holds at most ${maxColumns} columns. Remove one to add another.`)
  }
}

const findColumn = <T extends { id: string }>(columns: readonly T[], columnId: string): T => {
  const column = columns.find((candidate) => candidate.id === columnId)
  if (!column) throw notAvailable()
  return column
}

const writeColumn = async (
  session: TeamDbSession, columnId: string,
  next: { key: string; name: string; description: string; kind: TableColumnKind; options: TableColumnOptions;
    required: boolean; unique: boolean },
): Promise<void> => {
  await session.client.query(
    `UPDATE td.columns SET key = $2, name = $3, description = $4, kind = $5, options = $6::jsonb, required = $7,
      is_unique = $8 WHERE id = $1`,
    [columnId, next.key, next.name, next.description, next.kind, JSON.stringify(next.options), next.required,
      next.unique])
}

const reloadColumn = async (session: TeamDbSession, tableId: string, columnId: string): Promise<TableColumn> =>
  publicColumn(findColumn(await selectColumns(session.client, tableId, 'all'), columnId))

export const addColumn = async (
  deps: TeamDataDeps, viewer: TableViewer, tableId: string, definition: TableColumnDefinition,
): Promise<ColumnResult> => inTeamDatabase(deps, viewer, 'write', async (session) => {
  await assertTeamDatabaseHasRoom(deps.teamData, session, deps.now)
  const { table, columns } = await lockedTable(session, viewer, tableId)
  assertColumnRoom(deps, columns.length)
  const at = nowOf(deps)
  const column = await insertColumn(session.client, definition, {
    table, taken: new Set(columns.map((candidate) => candidate.key)),
    position: Math.max(0, ...columns.map((candidate) => candidate.position)) + 1,
    liveRows: table.rowCount, actor: tableActorRef(viewer.actor), at, path: '',
  })
  await touchTable(session.client, table.id, tableActorRef(viewer.actor), at, { schema: true })
  const seq = await appendTableChange(session.client, { tableId: table.id, kind: 'column.add', actor: viewer.actor,
    at, detail: { columnId: column.id } })
  return { column: publicColumn(column), seq }
})

/** What changing the column's type would empty, without changing it. */
export const previewColumnTypeChange = async (
  deps: TeamDataDeps, viewer: TableViewer, tableId: string, columnId: string,
  to: { kind: TableColumnKind; options?: unknown },
): Promise<TableTypeChangePreview> => inTeamDatabase(deps, viewer, 'read', async (session) => {
  const { table, columns } = await loadReadableTable(session, viewer, tableId)
  return previewTypeChange(session.client, table.physical, findColumn(columns, columnId), to)
})

/**
 * Rename, describe, change options or the type, or turn `required` and
 * `unique` on or off. A type change that would empty values is refused with
 * the preview unless `emptyUnconvertible`; turning on `required` or `unique`
 * is refused while cells are empty or values repeat.
 */
export const updateColumn = async (
  deps: TeamDataDeps, viewer: TableViewer, tableId: string, columnId: string, update: TableColumnUpdate,
): Promise<ColumnResult> => inTeamDatabase(deps, viewer, 'write', async (session) => {
  const { client } = session
  const { table, columns } = await lockedTable(session, viewer, tableId)
  const column = findColumn(columns, columnId)
  const key = update.key === undefined || update.key === column.key ? column.key
    : resolveColumnKey(update.key, column.name, new Set(columns.map((candidate) => candidate.key)), pointer('key'))
  const kind = update.kind ?? column.kind
  const kindChanged = kind !== column.kind
  let options = column.options
  if (kindChanged) {
    options = (await applyTypeChange(client, table.physical, column,
      { kind, options: update.options, emptyUnconvertible: update.emptyUnconvertible })).options
  } else if (update.options !== undefined) {
    options = optionsFor(kind, update.options, pointer('options'))
    if ('choices' in column.options && 'choices' in options) {
      const kept = new Set(options.choices.map((choice) => choice.code))
      const removed = column.options.choices.map((choice) => choice.code).filter((code) => !kept.has(code))
      await assertChoicesUnused(client, table.physical, column, removed, pointer('options', 'choices'))
    }
  }
  const required = update.required ?? column.required
  const unique = update.unique ?? column.unique
  const checked = { physical: column.physical, kind, name: column.name }
  if (required && (!column.required || kindChanged)) {
    await assertNoEmptyCells(client, table.physical, checked, pointer('required'))
  }
  if (unique && (!column.unique || kindChanged)) {
    await assertNoRepeats(client, table.physical, checked, pointer('unique'))
  }
  const next = { key, name: update.name ?? column.name, description: update.description ?? column.description,
    kind, options, required, unique }
  const fields = changedFields(
    { key: column.key, name: column.name, description: column.description, kind: column.kind,
      options: column.options, required: column.required, unique: column.unique }, next)
  if (Object.keys(fields).length === 0) return { column: publicColumn(column), seq: null }
  await writeColumn(session, column.id, next)
  if (kindChanged || required !== column.required || unique !== column.unique) {
    await syncColumnConstraints(client, table.physical, { physical: column.physical, kind, required, unique },
      { rebuildUnique: kindChanged || unique !== column.unique })
  }
  const at = nowOf(deps)
  await touchTable(client, table.id, tableActorRef(viewer.actor), at, { schema: true })
  const seq = await appendTableChange(client, { tableId: table.id, kind: 'column.update', actor: viewer.actor, at,
    detail: { columnId: column.id, fields } })
  return { column: await reloadColumn(session, table.id, column.id), seq }
})

/** The column leaves the table and its views; its values stay, restorable for 30 days. */
export const removeColumn = async (
  deps: TeamDataDeps, viewer: TableViewer, tableId: string, columnId: string,
): Promise<ColumnResult> => inTeamDatabase(deps, viewer, 'write', async (session) => {
  const { client } = session
  const { table, columns } = await lockedTable(session, viewer, tableId)
  const column = findColumn(columns, columnId)
  const at = nowOf(deps)
  const actor = tableActorRef(viewer.actor)
  await client.query('UPDATE td.columns SET removed_at = $2, removed_by = $3 WHERE id = $1', [column.id, at, actor])
  await syncColumnConstraints(client, table.physical, column, { removed: true })
  await touchTable(client, table.id, actor, at, { schema: true })
  const seq = await appendTableChange(client, { tableId: table.id, kind: 'column.remove', actor: viewer.actor, at,
    detail: { columnId: column.id } })
  return { column: await reloadColumn(session, table.id, column.id), seq }
})

/**
 * Back into the table. A key another column took meanwhile is made unique
 * again; rows written while it was away are empty in it, so `required` and
 * `unique` come back only when the rows still satisfy them.
 */
export const restoreColumn = async (
  deps: TeamDataDeps, viewer: TableViewer, tableId: string, columnId: string,
): Promise<ColumnResult> => inTeamDatabase(deps, viewer, 'write', async (session) => {
  const { client } = session
  const { table, columns } = await lockedTable(session, viewer, tableId)
  const column = findColumn(await selectColumns(client, table.id, 'removed'), columnId)
  assertColumnRoom(deps, columns.length)
  const key = uniqueKey(column.key, new Set(columns.map((candidate) => candidate.key)), 'column')
  const holds = async (check: () => Promise<void>): Promise<boolean> => {
    try {
      await check()
      return true
    } catch (error) {
      if (isTeamDataRefusal(error, 'empty_required_cells') || isTeamDataRefusal(error, 'repeated_values')) return false
      throw error
    }
  }
  const required = column.required && await holds(() => assertNoEmptyCells(client, table.physical, column, ''))
  const unique = column.unique && await holds(() => assertNoRepeats(client, table.physical, column, ''))
  const at = nowOf(deps)
  const actor = tableActorRef(viewer.actor)
  await client.query(`UPDATE td.columns SET removed_at = NULL, removed_by = NULL, key = $2, required = $3,
    is_unique = $4, position = $5 WHERE id = $1`,
  [column.id, key, required, unique, Math.max(0, ...columns.map((candidate) => candidate.position)) + 1])
  await syncColumnConstraints(client, table.physical, { ...column, required, unique }, { rebuildUnique: true })
  await touchTable(client, table.id, actor, at, { schema: true })
  const fields = changedFields({ key: column.key, required: column.required, unique: column.unique },
    { key, required, unique })
  const seq = await appendTableChange(client, { tableId: table.id, kind: 'column.restore', actor: viewer.actor, at,
    detail: { columnId: column.id, ...(Object.keys(fields).length > 0 ? { fields } : {}) } })
  return { column: await reloadColumn(session, table.id, column.id), seq }
})

/** The whole new order of the table's live columns. */
export const reorderColumns = async (
  deps: TeamDataDeps, viewer: TableViewer, tableId: string, columnIds: readonly string[],
): Promise<TableChangeResult<{ columns: TableColumn[] }>> => inTeamDatabase(deps, viewer, 'write', async (session) => {
  const { client } = session
  const { table, columns } = await lockedTable(session, viewer, tableId)
  const live = new Set(columns.map((column) => column.id))
  const named = new Set(columnIds)
  if (named.size !== columnIds.length || named.size !== live.size || columnIds.some((id) => !live.has(id))) {
    throw refuse('invalid_document', pointer('columnIds'),
      'Name every live column of the table once, in its new order.', { alternatives: [...live] })
  }
  await client.query(`UPDATE td.columns AS c SET position = o.position FROM unnest($1::uuid[]) WITH ORDINALITY
    AS o(id, position) WHERE c.id = o.id`, [columnIds])
  const at = nowOf(deps)
  await touchTable(client, table.id, tableActorRef(viewer.actor), at, { schema: true })
  const seq = await appendTableChange(client, { tableId: table.id, kind: 'column.update', actor: viewer.actor, at,
    detail: { fields: { order: { before: columns.map((column) => column.id), after: [...columnIds] } } } })
  return { columns: (await selectColumns(client, table.id)).map(publicColumn), seq }
})
