import '../table-sheet.css'
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { TableRow } from '@nessie/schemas'
import { useViewport } from '../../../../hooks/useViewport'
import { useToasts } from '../../../../providers/ToastProvider'
import { Icon } from '../../../primitives/icons'
import { tableRefusalMessage, useReorderColumns, useUpdateColumn } from '../api'
import type { TableGridSlotProps } from '../page/slot-props'
import { isTableFull } from '../page-state'
import type { CellField } from './CellEditor'
import { ColumnDialog, type ColumnDialogMode } from './ColumnDialog'
import { reorderedIds } from './column-order'
import { columnType, type GridColumn } from './column-types'
import {
  FOOTER_HEIGHT, GUTTER_WIDTH, HEADER_HEIGHT, OVERSCAN_ROWS, rowHeight, SKELETON_ROWS, stickyStyle,
} from './grid-geometry'
import { rangeBox, type GridCell } from './grid-keys'
import { GridBulkBar } from './GridBulkBar'
import { GridColumnMenu } from './GridColumnMenu'
import { GridFooter } from './GridFooter'
import { GridHeader } from './GridHeader'
import { GridRow, GridSkeletonRow, type GridRowEvents } from './GridRow'
import { GridFullLine } from './GridStates'
import { filterTarget, NO_SELECTION, rowIdsPredicate, toggleRow, type RowSelection } from './row-selection'
import { TableRowsStateFrame } from './TableRowsStateFrame'
import { useGridController } from './useGridController'
import { useGridLayout } from './useGridLayout'
import { useAddRowRequest, type GridRows } from './useGridRows'
import { useOpenView } from './useOpenView'
import { useOptimisticCells } from './useOptimisticCells'
import { useRowWrites } from './useRowWrites'
import { useVirtualizedTableRows, useVisibleColumns } from './useVirtualizedTableRows'
import { useCellFlash, type TableLive } from '../query/live/useTableLiveChanges'

type TableGridProps = TableGridSlotProps & {
  data: GridRows; locale: string; yesNo: { yes: string; no: string }
  /** The last Add row press already answered (see `useAddRowRequest`). */
  addRowHandled: number
  /** Live changes from other people and agents: which cells to flash. */
  live: TableLive
}

/**
 * The grid a person edits a table in: rows read 200 at a time as they scroll,
 * a header that stays at the top, the row-number gutter and the first column
 * fixed while the rest scroll sideways, the footer at the bottom. It is not
 * the spreadsheet widget. docs/plans/2026-11-17-team-databases/interface.md → "The grid"
 */
export const TableGrid = ({
  addRowHandled, addRowRequest, data, detail, finishEditRef, live, locale, onExportRows, onImportRows, state, yesNo,
}: TableGridProps) => {
  const { t } = useTranslation('tablesGrid')
  const { pushToast } = useToasts()
  const { capabilities: { coarsePointer } } = useViewport()
  const ROW = rowHeight(coarsePointer)
  const canEdit = detail.access.canEdit
  const view = useOpenView(detail)
  const { allColumns, columns } = useVisibleColumns(detail.columns, state.parts.hidden)
  const layout = useGridLayout(detail, view)
  // One array for as long as the widths hold, so a row redraws only when its own cells change.
  const widthsKey = columns.map(layout.widthOf).join(',')
  const widths = useMemo(() => widthsKey ? widthsKey.split(',').map(Number) : [], [widthsKey])
  const writes = useRowWrites(detail)
  const cells = useOptimisticCells(data.rows, writes)
  const rename = useUpdateColumn(detail.table.id)
  const reorder = useReorderColumns(detail.table.id)
  const { rows } = cells
  // Select all is a write by filter. A new search can have the same count
  // and entirely different rows, even before its first page has arrived.
  const search = filterTarget(state.parts.where, state.parts.search).search
  const canSelect = canEdit && !data.showingPreviousQuery && !data.error && search === state.query.search
  const scope = JSON.stringify([detail.table.id, canEdit, state.parts.where, search])
  const [selectionScope, setSelectionScope] = useState(scope)
  const [selection, setSelection] = useState<RowSelection>(NO_SELECTION)
  if (selectionScope !== scope) {
    setSelectionScope(scope)
    setSelection(NO_SELECTION)
  }
  const [menu, setMenu] = useState<{ column: GridColumn; anchor: RefObject<HTMLElement | null> } | null>(null)
  const [dialog, setDialog] = useState<ColumnDialogMode | null>(null)
  const [inserted, setInserted] = useState<{ id: string; wantsFocus: () => boolean } | null>(null)

  const { items, scrollRef, virtualizer } = useVirtualizedTableRows({
    estimateSize: ROW,
    loadMore: data.loadMore,
    overscan: OVERSCAN_ROWS,
    rowCount: rows.length,
    scrollPaddingEnd: FOOTER_HEIGHT,
    scrollPaddingStart: HEADER_HEIGHT,
  })

  const reveal = (cell: GridCell) => {
    virtualizer.scrollToIndex(cell.row, { align: 'auto' })
    const element = scrollRef.current
    if (!element || cell.col === 0) return
    const fixed = GUTTER_WIDTH + (widths[0] ?? 0)
    const left = fixed + widths.slice(1, cell.col).reduce((sum, width) => sum + width, 0)
    const right = left + (widths[cell.col] ?? 0)
    if (left < element.scrollLeft + fixed) element.scrollLeft = left - fixed
    else if (right > element.scrollLeft + element.clientWidth) element.scrollLeft = right - element.clientWidth
  }
  const controller = useGridController({ canEdit, columns, locale, reveal, rows, save: cells.save, writes, yesNo })

  // The virtualizer can remove the input while its draft still belongs to
  // the grid. A query action must finish that edit even without a blur.
  const field = useRef<CellField>(null)
  const finishEdit = () => {
    const { editing } = controller
    if (!editing) return true
    const text = field.current?.value ?? editing.text
    if (!editing.error && controller.commit({ text, drow: 0, dcol: 0 })) return true
    reveal(editing.cell)
    field.current?.focus({ preventScroll: true })
    return false
  }
  useImperativeHandle(finishEditRef, () => finishEdit)

  // Once the authoritative read places a draft elsewhere, reveal that same
  // record once. Keystrokes and ordinary scrolling must not move the viewport.
  const previousEdit = useRef(controller.editing)
  useEffect(() => {
    const previous = previousEdit.current
    const next = controller.editing
    previousEdit.current = next
    if (previous && next && previous.original.id === next.original.id && previous.cell.row !== next.cell.row) {
      virtualizer.scrollToIndex(next.cell.row, { align: 'auto' })
    }
  }, [controller.editing, virtualizer])

  // A row just added: once it is among the rows, the cursor goes into its first cell.
  useEffect(() => {
    if (!inserted) return
    if (!inserted.wantsFocus() || controller.editing) { setInserted(null); return }
    const index = rows.findIndex((row) => row.id === inserted.id)
    if (index < 0) return
    setInserted(null)
    const cell = { row: index, col: 0 }
    // Editing a Yes/No cell immediately toggles it. Adding a blank row
    // should place the cursor there without writing a value.
    if (columns[0] && columnType(columns[0]) === 'boolean') {
      controller.select(cell)
      scrollRef.current?.focus({ preventScroll: true })
    } else {
      controller.startEdit(cell)
    }
    virtualizer.scrollToIndex(index, { align: 'auto' })
  }, [columns, controller, inserted, rows, scrollRef, virtualizer])

  const { addRow, cancelRowFocus } = useAddRowRequest(addRowRequest, addRowHandled, state, async wantsFocus => {
    if (!finishEdit()) return
    const row = await writes.addRow()
    if (!row) return
    data.addLocal(row)
    if (wantsFocus()) setInserted({ id: row.id, wantsFocus })
  })
  const flashing = useCellFlash(rows, live)

  const latest = useRef({ controller, finishEdit, selection, rows })
  latest.current = { controller, finishEdit, selection, rows }
  const events = useMemo<GridRowEvents>(() => ({
    field,
    pointerDown: (cell, extend) => {
      if (!latest.current.finishEdit()) return
      scrollRef.current?.focus({ preventScroll: true })
      latest.current.controller.select(cell, extend)
    },
    doubleClick: (cell) => {
      if (latest.current.finishEdit()) latest.current.controller.startEdit(cell)
    },
    toggle: (cell) => {
      if (!latest.current.finishEdit()) return
      scrollRef.current?.focus({ preventScroll: true })
      latest.current.controller.select(cell, false)
      latest.current.controller.toggle(cell)
    },
    check: (row: TableRow) => setSelection((current) =>
      toggleRow(current, row.id, latest.current.rows.map((entry) => entry.id))),
    changeDraft: (text) => latest.current.controller.changeDraft(text),
    commit: (commit) => {
      const closed = latest.current.controller.commit(commit)
      // A key that saved hands the keyboard back to the grid. A click already moved it.
      if (closed && (commit.drow !== 0 || commit.dcol !== 0)) scrollRef.current?.focus({ preventScroll: true })
    },
    cancel: () => {
      latest.current.controller.cancel()
      scrollRef.current?.focus({ preventScroll: true })
    },
  }), [scrollRef])

  const total = data.total
  // A blank row need not match the current search until the person fills it in.
  const visibleCount = total === null ? null : Math.max(total, rows.length)
  const allSelected: boolean | 'mixed' = selection.kind === 'all' ? true : selection.ids.size === 0 ? false
    : selection.ids.size === visibleCount ? true : 'mixed'
  const box = controller.range ? rangeBox(controller.range) : null
  const empty = !data.loading && !data.error && visibleCount === 0
  const bodyHeight = data.loading ? SKELETON_ROWS * ROW : rows.length * ROW

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2" data-testid="table-grid">
      <GridFullLine detail={detail} />
      <div className="table-sheet-frame flex min-h-0 flex-1 flex-col overflow-hidden bg-[color:var(--panel)]">
        <div aria-label={t('grid.label', { name: detail.table.name })} aria-multiselectable
          aria-rowcount={visibleCount ?? -1}
          className="table-sheet relative isolate min-h-0 flex-1 overflow-auto outline-none focus-visible:ring-2
            focus-visible:ring-inset focus-visible:ring-[color:var(--sheet-cursor)]"
          data-theme="daylight"
          onKeyDownCapture={cancelRowFocus} onPointerDownCapture={cancelRowFocus}
          onCopy={controller.onCopy} onKeyDown={controller.onKeyDown} onPaste={controller.onPaste} ref={scrollRef}
          role="grid" tabIndex={0}>
          <GridHeader activeCol={controller.range?.anchor.col ?? null} allSelected={allSelected} canEdit={canEdit}
            canSelect={canSelect && rows.length > 0} columns={columns}
            onAddColumn={() => setDialog({ kind: 'add' })} onMenu={(column, anchor) => setMenu({ column, anchor })}
            onRename={(column, name) => rename.mutate({ columnId: column.id, update: { name } }, {
              onError: (error) => pushToast({ title: tableRefusalMessage(error), body: '' }) })}
            onReorder={(targetId, draggedId) => reorder.mutate(
              { columnIds: reorderedIds(allColumns, targetId, draggedId) },
              { onError: (error) => pushToast({ title: tableRefusalMessage(error), body: '' }) },
            )}
            onResize={layout.setWidth}
            onSelectAll={(checked) => {
              if (!checked || !visibleCount) setSelection(NO_SELECTION)
              else if (total && total >= rows.length) setSelection({ kind: 'all', count: total })
              else setSelection({ kind: 'ids', ids: new Set(rows.map((row) => row.id)) })
            }}
            widthOf={layout.widthOf} />
          <TableRowsStateFrame
            canEdit={canEdit}
            empty={empty}
            error={data.error}
            onAddRow={addRow}
            onImportRows={onImportRows}
            onRetry={data.refetch}
            state={state}
          />
          {!data.error && !empty ? (
            <div className="relative w-max min-w-full" style={{ height: bodyHeight }}>
              {data.loading
                ? Array.from({ length: SKELETON_ROWS }, (_, index) => (
                  <GridSkeletonRow height={ROW} key={index} top={index * ROW} widths={widths} />))
                : items.map((item) => {
                  const row = rows[item.index]
                  if (!row) return null
                  const inRows = box && item.index >= box.top && item.index < box.top + box.rows
                  const editing = controller.editing?.cell.row === item.index ? controller.editing : null
                  return (
                    <GridRow canEdit={canEdit} canSelect={canSelect}
                      checked={selection.kind === 'all' || selection.ids.has(row.id)}
                      columns={columns} cursor={controller.range?.anchor.row === item.index
                        ? controller.range.anchor.col : null}
                      editing={editing} events={events} flashing={flashing} height={ROW} index={item.index}
                      key={row.id} locale={locale}
                      row={row} selected={inRows && box ? [box.left, box.left + box.cols - 1] : null} top={item.start}
                      widths={widths} yesNo={yesNo} />
                  )
                })}
            </div>
          ) : null}
          {canEdit && !data.loading && !data.error && !empty ? (
            <button className="flex w-max min-w-full items-center border-b border-[color:var(--sheet-gridline)]
              text-left text-[13px] text-[color:var(--sheet-ink-muted)] hover:bg-[color:var(--sheet-row-hover)]
              hover:text-[color:var(--sheet-ink)] disabled:cursor-default disabled:opacity-60
              disabled:hover:bg-transparent" data-testid="grid-add-line"
              disabled={isTableFull(detail)} onClick={addRow} style={{ height: ROW }} type="button">
              <span className="flex h-full shrink-0 items-center justify-center border-r
                border-[color:var(--sheet-header-edge)] bg-[color:var(--sheet-header-bg)]"
                style={{ width: GUTTER_WIDTH, ...stickyStyle(0, 'body') }}><Icon name="plus" size="xs" /></span>
              <span className="px-2.5" style={stickyStyle(GUTTER_WIDTH, 'body')}>
                {data.loadingMore ? t('grid.loadingMore') : t('grid.addRow')}
              </span>
            </button>
          ) : null}
          {!empty ? (
            <GridFooter columns={columns} footer={layout.footer} locale={locale} onChoose={layout.setFooter}
              rowsQuery={state.query} shown={total} tableId={detail.table.id} widths={widths} yesNo={yesNo} />
          ) : null}
        </div>
        {canSelect ? (
          <GridBulkBar detail={detail} key={scope}
            onClear={() => setSelection((current) => current === selection ? NO_SELECTION : current)}
            onDeleted={data.removeLocal} onExportRows={onExportRows} search={state.query.search ?? ''}
            selection={selection} where={state.query.where ?? null} />
        ) : null}
      </div>
      <GridColumnMenu detail={detail} onClose={() => setMenu(null)} onDialog={setDialog} open={menu} state={state} />
      {dialog ? (
        <ColumnDialog detail={detail} key={dialog.kind === 'edit' ? dialog.column.id : dialog.kind}
          mode={dialog} onClose={() => setDialog(null)}
          onShowRows={(ids) => { state.setSummary(null); state.setWhere(rowIdsPredicate(ids)) }} />
      ) : null}
    </div>
  )
}
