import type { TableAlterToolInput, TableColumn, TableSummary } from '@nessie/schemas'

import {
  addColumn, removeColumn, restoreColumn, updateColumn,
} from '../catalog/columns.js'
import { deleteTable, getTable, restoreTable, updateTable } from '../catalog/tables.js'
import { teamDatabaseRefusal } from '../errors.js'
import { readTableBin } from '../history/bin.js'
import type { TableViewer, TeamDataDeps } from '../types.js'

// `table_alter`: one change to a table's structure a call, each through the
// function a person's Table settings or column menu calls. A column is named
// by its key, or by its id once removed.

export type TableAlterOutcome = {
  result: { table?: TableSummary; column?: TableColumn; columns?: TableColumn[] }
  table: { id: string; projectId: string | null }
  seq: number | null
}

const columnOf = <T extends { id: string; key: string }>(columns: readonly T[], ref: string): T => {
  const column = columns.find((candidate) => candidate.key === ref || candidate.id === ref)
  if (!column) throw teamDatabaseRefusal('not_available')
  return column
}

/** A removed column of a live table, by its key or id: newest first when a key was removed twice. */
const removedColumnOf = async (
  deps: TeamDataDeps, viewer: TableViewer, tableKey: string, ref: string,
): Promise<{ table: TableSummary; column: TableColumn }> => {
  const entry = (await readTableBin(deps, viewer)).tables.find((candidate) => candidate.table.key === tableKey)
  const column = entry?.removedColumns.filter((candidate) => candidate.key === ref || candidate.id === ref)
    .sort((a, b) => (b.removedAt ?? '').localeCompare(a.removedAt ?? ''))[0]
  if (!entry || !column) throw teamDatabaseRefusal('not_available')
  return { table: entry.table, column }
}

/** The newest deleted table of this key the viewer may read. */
const deletedTableOf = async (deps: TeamDataDeps, viewer: TableViewer, key: string): Promise<TableSummary> => {
  const table = (await readTableBin(deps, viewer)).deletedTables.filter((candidate) => candidate.key === key)
    .sort((a, b) => (b.deletedAt ?? '').localeCompare(a.deletedAt ?? ''))[0]
  if (!table) throw teamDatabaseRefusal('not_available')
  return table
}

export const alterTable = async (
  deps: TeamDataDeps, viewer: TableViewer, input: TableAlterToolInput,
): Promise<TableAlterOutcome> => {
  const live = () => getTable(deps, viewer, input.table)
  switch (input.action) {
    case 'restore_table': {
      const deleted = await deletedTableOf(deps, viewer, input.table)
      const { table, seq } = await restoreTable(deps, viewer, deleted.id)
      return { result: { table }, table, seq }
    }
    case 'restore_column': {
      const { table, column } = await removedColumnOf(deps, viewer, input.table, input.column)
      const restored = await restoreColumn(deps, viewer, table.id, column.id)
      return { result: { column: restored.column }, table, seq: restored.seq }
    }
    case 'add_column': {
      const { table } = await live()
      const { column, seq } = await addColumn(deps, viewer, table.id, input.column)
      return { result: { column }, table, seq }
    }
    case 'update_column': {
      const { table, columns } = await live()
      const { name, key, description, kind, options, required, unique, emptyUnconvertible } = input
      const { column, seq } = await updateColumn(deps, viewer, table.id, columnOf(columns, input.column).id,
        { name, key, description, kind, options, required, unique, emptyUnconvertible })
      return { result: { column }, table, seq }
    }
    case 'remove_column': {
      const { table, columns } = await live()
      const { column, seq } = await removeColumn(deps, viewer, table.id, columnOf(columns, input.column).id)
      return { result: { column }, table, seq }
    }
    case 'update_table': {
      const { table } = await live()
      const changed = await updateTable(deps, viewer, table.id, {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
      })
      return { result: { table: changed.table, columns: changed.columns }, table: changed.table, seq: changed.seq }
    }
    case 'delete_table': {
      const { table } = await live()
      const deleted = await deleteTable(deps, viewer, table.id)
      return { result: { table: deleted.table }, table: deleted.table, seq: deleted.seq }
    }
  }
}
