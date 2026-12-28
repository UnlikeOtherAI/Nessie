import { useTranslation } from 'react-i18next'
import type { TableRow } from '@nessie/schemas'
import { useOpenRoute } from '../../../../../navigation/useOpenRoute'
import { Icon } from '../../../../primitives/icons'
import { SkeletonBlock } from '../../../../primitives/Skeleton'
import type { TableGridSlotProps } from '../../page/slot-props'
import { useTablesPaths } from '../../paths'
import { cellKey } from '../../query/live/live-changes'
import { useCellFlash, type TableLive } from '../../query/live/useTableLiveChanges'
import { formatCell } from '../cell-format'
import type { GridColumn } from '../column-types'
import { SKELETON_ROWS } from '../grid-geometry'
import { GridFullLine } from '../GridStates'
import { TableRowsStateFrame } from '../TableRowsStateFrame'
import { useAddRowRequest, type GridRows } from '../useGridRows'
import { useRowWrites } from '../useRowWrites'
import { useVirtualizedTableRows, useVisibleColumns } from '../useVirtualizedTableRows'

const ITEM_HEIGHT = 64

type TableRowListProps = TableGridSlotProps & {
  data: GridRows
  locale: string
  yesNo: { yes: string; no: string }
  live?: TableLive
  addRowHandled: number
}

/** A row's title and the line under it: the first column, then the next two. */
export const rowSummary = (
  row: TableRow, columns: readonly GridColumn[], locale: string, yesNo: { yes: string; no: string },
): { title: string; line: string } => {
  const [first, ...rest] = columns
  const text = (column: GridColumn) => formatCell(column, row.values[column.key], locale, yesNo)
  return {
    title: first ? text(first) : '',
    line: rest.slice(0, 2).map(text).filter(Boolean).join(' · '),
  }
}

export const TableRowList = ({
  addRowHandled, addRowRequest, data, detail, live, locale, onImportRows, state, yesNo,
}: TableRowListProps) => {
  const { t } = useTranslation('tablesGrid')
  const openRoute = useOpenRoute()
  const paths = useTablesPaths()
  const writes = useRowWrites(detail)
  const { columns } = useVisibleColumns(detail.columns, state.parts.hidden)
  const { rows } = data
  const flashing = useCellFlash(rows, live)
  const lit = (row: TableRow) => [...flashing].some((cell) => cell.startsWith(cellKey(row.id, '')))
  const { items, scrollRef, virtualizer } = useVirtualizedTableRows({
    estimateSize: ITEM_HEIGHT,
    loadMore: data.loadMore,
    overscan: 8,
    rowCount: rows.length,
  })

  const open = (rowId: string) => void openRoute(paths.row(detail.table.id, rowId))
  const { addRow, cancelRowFocus } = useAddRowRequest(addRowRequest, addRowHandled, state, async wantsFocus => {
    const row = await writes.addRow()
    if (row && wantsFocus()) open(row.id)
  })

  const empty = !data.loading && !data.error && data.total === 0
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2" data-testid="table-row-list">
      <GridFullLine detail={detail} />
      <TableRowsStateFrame
        canEdit={detail.access.canEdit}
        empty={empty}
        error={data.error}
        onAddRow={addRow}
        onImportRows={onImportRows}
        onRetry={data.refetch}
        state={state}
      />
      {data.loading ? (
        <ul aria-busy className="grid divide-y divide-[color:var(--sep)]">
          {Array.from({ length: SKELETON_ROWS }, (_, index) => (
            <li className="grid gap-2 py-3" key={index}>
              <SkeletonBlock className="h-4 w-1/2" />
              <SkeletonBlock className="h-3 w-3/4" />
            </li>
          ))}
        </ul>
      ) : null}
      {!data.loading && !data.error && !empty ? (
        <div className="min-h-0 flex-1 overflow-auto" ref={scrollRef}>
          <ul aria-label={t('grid.label', { name: detail.table.name })} className="relative"
            style={{ height: virtualizer.getTotalSize() }}>
            {items.map((item) => {
              const row = rows[item.index]
              if (!row) return null
              const summary = rowSummary(row, columns, locale, yesNo)
              return (
                <li className={`absolute left-0 w-full border-b border-[color:var(--sep)] transition-colors duration-700
                  ${lit(row) ? 'bg-[color:var(--accent-soft)]' : ''}`} key={row.id}
                  style={{ top: item.start, height: ITEM_HEIGHT }}>
                  <button className="flex h-full w-full items-center gap-3 text-left"
                    onClick={() => { cancelRowFocus(); open(row.id) }}
                    type="button">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-[color:var(--tx)]">
                        {summary.title || t('phone.untitled')}
                      </span>
                      {summary.line ? (
                        <span className="block truncate text-xs text-[color:var(--tx3)]">{summary.line}</span>
                      ) : null}
                    </span>
                    <span className="shrink-0 text-[color:var(--tx3)]"><Icon name="chevronRight" size="sm" /></span>
                  </button>
                </li>
              )
            })}
          </ul>
          {data.loadingMore ? (
            <p className="py-3 text-center text-xs text-[color:var(--tx3)]">{t('grid.loadingMore')}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
