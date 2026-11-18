import { useMemo } from 'react'
import type { TableColumn, TableDetailResponse, TableHistoryEntry, TableQuery } from '@nessie/schemas'
import { useTableQuery, useTablesBin } from '../api'
import { formatCell } from '../grid/cell-format'
import { liveColumns } from '../grid/column-types'
import { rowIdsPredicate } from '../grid/row-selection'
import { namedRowIds } from './history-sentence'

/**
 * What the drawer's sentences name: every column by id, removed ones too (from
 * Recently deleted), and each row a single-row change touched, by its first
 * column, read in one query for the rows on screen. A row since deleted has no
 * name to read, and the sentence says "a row".
 */
export const useHistoryNames = (
  detail: TableDetailResponse, entries: readonly TableHistoryEntry[], locale: string,
  yesNo: { yes: string; no: string },
) => {
  const bin = useTablesBin()
  const first = liveColumns(detail.columns)[0]
  const ids = useMemo(() => namedRowIds(entries), [entries])
  const query: TableQuery | null = first && ids.length > 0 ? {
    version: '0', mode: 'records', from: detail.table.key, select: [first.key], where: rowIdsPredicate(ids),
    take: ids.length,
  } : null
  const rows = useTableQuery(detail.table.id, query)
  return useMemo(() => {
    const columns = new Map<string, TableColumn>(detail.columns.map((column) => [column.id, column]))
    const removed = bin.data?.tables.find((entry) => entry.table.id === detail.table.id)?.removedColumns ?? []
    for (const column of removed) if (!columns.has(column.id)) columns.set(column.id, column)
    const names = new Map<string, string>()
    if (first && rows.data?.mode === 'records') {
      for (const row of rows.data.rows) {
        const name = formatCell(first, row.values[first.key], locale, yesNo)
        if (name) names.set(row.id, name)
      }
    }
    return {
      column: (columnId: string) => columns.get(columnId) ?? null,
      rowName: (rowId: string) => names.get(rowId) ?? null,
    }
  }, [bin.data, detail.columns, detail.table.id, first, locale, rows.data, yesNo])
}
