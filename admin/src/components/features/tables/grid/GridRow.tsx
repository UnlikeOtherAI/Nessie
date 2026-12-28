import { memo, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { TableRow } from '@nessie/schemas'
import { SkeletonBlock } from '../../../primitives/Skeleton'
import { formatCount } from '../present'
import { CellEditor, type CellCommit, type CellField } from './CellEditor'
import { columnType, isNumericType, type GridColumn } from './column-types'
import { GUTTER_WIDTH, stickyStyle } from './grid-geometry'
import type { GridCell } from './grid-keys'
import { GridCellView } from './GridCellView'
import type { GridEditing } from './useGridController'
import { cellKey } from '../query/live/live-changes'

/** What a row does with a press; one stable object for every row, so a row redraws only when its own cells change. */
export type GridRowEvents = {
  field: RefObject<CellField | null>
  pointerDown: (cell: GridCell, extend: boolean) => void
  doubleClick: (cell: GridCell) => void
  toggle: (cell: GridCell) => void
  check: (row: TableRow) => void
  changeDraft: (text: string) => void
  commit: (commit: CellCommit) => void
  cancel: () => void
}

type GridRowProps = {
  row: TableRow
  index: number
  top: number
  height: number
  columns: readonly GridColumn[]
  widths: readonly number[]
  /** The selected columns in this row, first and last, or null when the selection does not reach it. */
  selected: readonly [number, number] | null
  /** The column of the cell the cursor is on, when it is in this row. */
  cursor: number | null
  editing: GridEditing | null
  checked: boolean
  canEdit: boolean
  canSelect: boolean
  locale: string
  yesNo: { yes: string; no: string }
  events: GridRowEvents
  /** Cells someone else just changed, lit once (`cellKey`). */
  flashing: ReadonlySet<string>
}

/** One row: its number (a tick on hover), then each cell, the first fixed while the rest scroll sideways. */
export const GridRow = memo(({
  canEdit, canSelect, checked, columns, cursor, editing, events, flashing, height, index, locale, row, selected, top,
  widths, yesNo,
}: GridRowProps) => {
  const { t } = useTranslation('tablesGrid')
  const number = index + 1
  return (
    <div aria-rowindex={number + 1} aria-selected={checked || undefined}
      className="group/row absolute left-0 flex w-max min-w-full shadow-[inset_0_-1px_0_var(--sheet-gridline)]"
      data-row-id={row.id} role="row"
      style={{ top, height }}>
      <div className={`flex shrink-0 items-center justify-center border-b border-r
        border-b-[color:var(--sheet-gridline)] border-r-[color:var(--sheet-header-edge)] text-xs tabular-nums
        ${cursor !== null || checked
          ? 'bg-[color:var(--sheet-header-active)] font-semibold text-[color:var(--sheet-header-active-ink)]'
          : 'bg-[color:var(--sheet-header-bg)] text-[color:var(--sheet-ink-muted)]'}`}
        role="rowheader" style={{ width: GUTTER_WIDTH, ...stickyStyle(0, 'body') }}>
        {canEdit ? (
          <input aria-label={t('selection.row', { number: formatCount(number) })} checked={checked}
            className={`h-4 w-4 accent-[var(--accent)] ${checked ? '' : 'hidden group-hover/row:block focus:block'}`}
            disabled={!canSelect} onChange={() => events.check(row)} type="checkbox" />
        ) : null}
        {/* Its own layer, without a background, so the number is drawn with greyscale smoothing: on Windows,
            ClearType's colour fringes made thin light digits read as two colours, 1 to 9 and 10 up. */}
        <span className={`[will-change:transform] ${canEdit ? (checked ? 'hidden' : 'group-hover/row:hidden') : ''}`}>
          {formatCount(number)}
        </span>
      </div>
      {columns.map((column, col) => {
        const inSelection = selected !== null && col >= selected[0] && col <= selected[1]
        const isCursor = cursor === col
        const isEditing = editing?.cell.col === col
        const type = columnType(column)
        const lit = flashing.has(cellKey(row.id, column.key))
        return (
          <div aria-selected={inSelection || undefined}
            className={`relative flex shrink-0 items-center overflow-visible border-b border-r px-2.5 text-[13px]
              text-[color:var(--sheet-ink)] border-b-[color:var(--sheet-gridline)]
              ${col === 0 ? 'border-r-[color:var(--sheet-header-edge)]' : 'border-r-[color:var(--sheet-gridline)]'}
              ${isNumericType(type) ? 'justify-end' : type === 'boolean' ? 'justify-center' : ''}
              transition-colors duration-700
              ${lit ? 'bg-[color:var(--sheet-flash)]' : inSelection && !isCursor ? 'bg-[color:var(--sheet-range)]'
                : checked ? 'bg-[color:var(--sheet-checked)]' : 'bg-[color:var(--sheet-bg)]'}
              ${isCursor ? 'shadow-[inset_0_0_0_2px_var(--sheet-cursor)]' : ''}`}
            data-col={col} data-row={index} key={column.id}
            onDoubleClick={() => events.doubleClick({ row: index, col })}
            onPointerDown={(event) => {
              if (event.button === 0) events.pointerDown({ row: index, col }, event.shiftKey)
            }}
            role="gridcell" style={{ width: widths[col], ...(col === 0 ? stickyStyle(GUTTER_WIDTH, 'body') : {}) }}>
            {/* A Yes/No box sits in the middle of its cell, across and down. */}
            <div className={type === 'boolean' ? 'flex min-w-0 flex-1 items-center justify-center self-stretch'
              : 'min-w-0 flex-1 overflow-hidden'}>
              <GridCellView canEdit={canEdit} column={column} locale={locale}
                onToggleBoolean={type === 'boolean' ? () => events.toggle({ row: index, col }) : undefined}
                value={row.values[column.key]} yesNo={yesNo} />
            </div>
            {isEditing && editing ? (
              <CellEditor column={column} error={editing.error} field={events.field} text={editing.text}
                key={`${row.id}:${column.id}`} label={column.name} onCancel={events.cancel} onCommit={events.commit}
                onDraftChange={events.changeDraft} />
            ) : null}
          </div>
        )
      })}
    </div>
  )
})
GridRow.displayName = 'GridRow'

/** A row still on its way: the same frame, with placeholders where the values go. */
type SkeletonRowProps = { height: number; top: number; widths: readonly number[] }

export const GridSkeletonRow = ({ height, top, widths }: SkeletonRowProps) => (
  <div aria-hidden className="absolute left-0 flex w-max min-w-full" style={{ top, height }}>
    <div className="shrink-0 border-b border-r border-b-[color:var(--sheet-gridline)]
      border-r-[color:var(--sheet-header-edge)] bg-[color:var(--sheet-header-bg)]"
      style={{ width: GUTTER_WIDTH, ...stickyStyle(0, 'body') }} />
    {widths.map((width, col) => (
      <div className="flex shrink-0 items-center border-b border-r border-[color:var(--sheet-gridline)]
        bg-[color:var(--sheet-bg)] px-2.5"
        key={col} style={{ width, ...(col === 0 ? stickyStyle(GUTTER_WIDTH, 'body') : {}) }}>
        <SkeletonBlock as="span" className="h-3 w-3/5" />
      </div>
    ))}
  </div>
)
