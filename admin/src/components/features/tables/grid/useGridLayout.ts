import { useState } from 'react'
import type { TableDetailResponse, TableFooterSummary, TableView } from '@nessie/schemas'
import { useToasts } from '../../../../providers/ToastProvider'
import { tableRefusalMessage, useUpdateTableView } from '../api'
import { columnType, DEFAULT_WIDTHS, type GridColumn } from './column-types'
import {
  browserStorage, layoutOfView, readStoredLayout, viewLayoutWith, writeStoredLayout, type GridLayout,
} from './grid-layout'

/**
 * Column widths and the footer's totals: kept with the view's layout when a
 * saved view is open, and per person in this browser for All rows. A drag
 * redraws as it goes and is kept when it ends.
 */
export const useGridLayout = (detail: TableDetailResponse, view: TableView | null) => {
  const { pushToast } = useToasts()
  const tableId = detail.table.id
  const updateView = useUpdateTableView(tableId)
  const [stored, setStored] = useState<{ tableId: string; layout: GridLayout }>(() => ({
    tableId, layout: readStoredLayout(tableId, browserStorage()),
  }))
  /** A width while its edge is being dragged, before it is kept. */
  const [dragging, setDragging] = useState<{ key: string; width: number } | null>(null)
  const local = stored.tableId === tableId ? stored.layout : readStoredLayout(tableId, browserStorage())
  const layout = view ? layoutOfView(view.layout) : local

  const keep = (next: GridLayout) => {
    if (view) {
      updateView.mutate({ viewId: view.id, update: { layout: viewLayoutWith(view.layout, next) } }, {
        onError: (error) => pushToast({ title: tableRefusalMessage(error), body: '' }),
      })
      return
    }
    setStored({ tableId, layout: next })
    writeStoredLayout(tableId, next, browserStorage())
  }

  const widthOf = (column: GridColumn): number =>
    dragging?.key === column.key ? dragging.width : layout.widths[column.key] ?? DEFAULT_WIDTHS[columnType(column)]

  const setWidth = (column: GridColumn, width: number, commit: boolean) => {
    if (!commit) { setDragging({ key: column.key, width }); return }
    setDragging(null)
    keep({ ...layout, widths: { ...layout.widths, [column.key]: width } })
  }

  const setFooter = (column: GridColumn, summary: TableFooterSummary) => {
    const footer = { ...layout.footer }
    if (summary === 'none') delete footer[column.key]
    else footer[column.key] = summary
    keep({ ...layout, footer })
  }

  return { footer: layout.footer, widthOf, setWidth, setFooter }
}
