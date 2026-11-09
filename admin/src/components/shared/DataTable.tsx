import { Fragment, useId, useLayoutEffect, useRef, useState, type ReactNode, type ReactElement, type ComponentPropsWithRef } from 'react'
import { useTranslation } from 'react-i18next'
import { SkeletonBlock } from '../primitives/Skeleton'
import { EmptyState } from './EmptyState'
import { ExpandableTable } from './ExpandableTable'

/**
 * The admin's one table.
 *
 * Seven `<table>` elements existed and they disagreed on everything a reader
 * notices: one wrapped itself in an extra frame, one hid a column below `sm`
 * while its sibling pinned a min-width and scrolled, one drew skeleton rows
 * while its sibling wrote "Loading…" in a cell, and the dashboard's table
 * opted out of the shared zebra entirely. None offered sorting.
 *
 * Columns are data, not markup, so the header cells, the alignment and the
 * skeleton can be derived rather than hand-kept in sync. Sorting is a server
 * round-trip by design — `onSortChange` reports the intent and the caller
 * re-queries; a table that re-sorts the page it happens to be holding lies
 * about the rows it is not holding. Authored dashboard bindings sort their
 * complete bounded dataset before supplying rows; this renderer does not sort.
 *
 * Record presentation owns its frame and is never placed inside a `Card`.
 * Embedded presentation leaves the frame to its bounded host and uses compact,
 * sticky headings and truncated cells while sharing column and row semantics.
 */

export type SortOrder = 'asc' | 'desc'

export type SortState = {
  field: string
  order: SortOrder
}

export type DataTableColumn<T> = {
  align?: 'left' | 'right'
  header: ReactNode
  /** Matches the API's `sort` field name when `sortable`. */
  key: string
  render: (row: T) => ReactNode
  /** Full formatted value when the presentation truncates a cell. */
  title?: (row: T) => string
  /**
   * Drops the column below the `sm` breakpoint. The caller is expected to fold
   * that value into the primary cell there, as `ActiveSessionsTable` does —
   * hiding data outright is not what this is for.
   */
  secondary?: boolean
  sortable?: boolean
  /** A CSS width for the column, e.g. `'1px'` to shrink-wrap an actions cell. */
  width?: string
  /** Hide the column below this responsive breakpoint while retaining the data in the row. */
  hideBelow?: 'sm' | 'md' | 'lg'
  /**
   * Drops the column while the table itself is narrower than 48rem — beside a
   * sidebar or a help rail as well as on a phone, which a viewport breakpoint
   * cannot see. The caller folds the value into the primary cell under
   * `@3xl:hidden`, which reads the same width.
   */
  hideWhenNarrow?: boolean
  /** Uses the narrower shared spacing for a checkbox or action column. */
  compact?: boolean
  /** Keeps an action-column heading available to assistive technology only. */
  headerSrOnly?: boolean
}

type DataTableProps<T> = {
  columns: DataTableColumn<T>[]
  /** Compact sticky cells inside a bounded content surface; records remain the default. */
  presentation?: 'records' | 'embedded'
  /** Layout of the shared viewport within its owning surface. */
  viewportClassName?: string
  /** Shown in place of the body when there are no rows and nothing is loading. */
  empty?: ReactNode
  /** Renders an empty-state row inside the shared table frame. */
  emptyRow?: ReactNode
  /** Whether this surface offers a full-screen inspection view for the table. */
  expandable: boolean
  /** Names the table for assistive tech and titles the expand dialog. */
  label: string
  /**
   * Fixed columns let a dense, responsive table bound long cell content. The
   * trailing Open column carries its own width there, so the columns without
   * one share the rest.
   */
  layout?: 'auto' | 'fixed'
  loading?: boolean
  /**
   * Keeps real columns readable on a narrow viewport; the viewport scrolls.
   *
   * Applied as `max(<value>, 100%)` because the scroll viewport's own
   * `min-width: 100%` (styles.css, `.admin-expandable-table__viewport > table`)
   * is a stylesheet rule an inline `min-width` silently outranks — so every
   * table that passed one shrink-wrapped its content and left its header rule
   * and zebra rows stopping short of the frame drawn around them.
   */
  minWidth?: string
  onRowClick?: (row: T) => void
  /** Some directory records are visible without an openable detail destination. */
  canOpenRow?: (row: T) => boolean
  /** Warm the destination through the navigation registry before opening. */
  onRowPrewarm?: (row: T) => void
  /** Adds the standard trailing disclosure action for a row-level detail view. */
  rowActionLabel?: (row: T) => string
  /** Explicit inline disclosures; the action remains a native button inside the table row. */
  renderRowDetails?: (row: T) => ReactNode
  isRowExpanded?: (row: T) => boolean
  onSortChange?: (next: SortState) => void
  /**
   * Per-row presentation, for a row the surface must show but must not present
   * as live — the Secrets table's rows pinned by a lock a level above, which
   * `ScopedSettingGate` renders the same way for a single control. It is a
   * class rather than a boolean because "dimmed" is one of the shapes this
   * takes, not the only one; it is never used to encode a row's data.
   */
  /** A row behavior such as sorting; preserves the shared table and cell rendering. */
  wrapRow?: (row: T, element: ReactElement<ComponentPropsWithRef<'tr'>>) => ReactNode
  rowClassName?: (row: T) => string | undefined
  rowKey: (row: T) => string
  rows: T[]
  skeletonRows?: number
  sort?: SortState
  /**
   * Below `sm`, each row becomes a block of its cells, one under another,
   * each under its column's heading, so a phone never scrolls sideways. The
   * first column names the row and carries no heading of its own there. For
   * a table whose rows are each one thing to read and decide, with a control
   * in a cell; a table to scan across keeps its columns and scrolls.
   */
  stackBelowSm?: boolean
}

const headCellClass = 'px-4 py-2 text-left'
const compactHeadCellClass = 'px-2 py-2 text-left'

const hiddenBelowClass = {
  sm: 'hidden sm:table-cell',
  md: 'hidden md:table-cell',
  lg: 'hidden lg:table-cell',
} as const

const hiddenClass = <T,>(column: DataTableColumn<T>) =>
  column.hideWhenNarrow ? 'hidden @3xl:table-cell'
    : column.hideBelow ? hiddenBelowClass[column.hideBelow]
      : column.secondary ? hiddenBelowClass.sm : ''

const cellClass = 'px-4 py-3 align-middle text-sm text-[color:var(--tx)]'
const compactCellClass = 'px-2 py-3 align-middle text-sm text-[color:var(--tx)]'

/**
 * The trailing Open column's width in a fixed table: the pointer-sized chevron button
 * and the cell's own 1rem of padding either side. Without one, a fixed table
 * gives it an equal share of what the other columns leave, like any column
 * with no width — half the row on a phone.
 */
const ROW_ACTION_COLUMN_WIDTH = 'calc(2rem + var(--table-row-open-target, 2rem))'

const SortIndicator = ({ order }: { order: SortOrder }) => (
  <span aria-hidden="true" className="ml-1 text-[color:var(--tx3)]">
    {order === 'asc' ? '↑' : '↓'}
  </span>
)

export const DataTable = <T,>({
  columns,
  presentation = 'records',
  viewportClassName,
  empty,
  emptyRow,
  expandable,
  label,
  layout = 'auto',
  loading = false,
  minWidth,
  onRowClick,
  canOpenRow,
  onRowPrewarm,
  rowActionLabel,
  renderRowDetails,
  isRowExpanded,
  onSortChange,
  rowClassName,
  wrapRow,
  rowKey,
  rows,
  skeletonRows = 5,
  sort,
  stackBelowSm = false,
}: DataTableProps<T>) => {
  const embedded = presentation === 'embedded'
  const { t } = useTranslation('common')
  const disclosureId = useId()
  const tableRef = useRef<HTMLTableElement>(null)
  const [detailsColumns, setDetailsColumns] = useState(columns.length + 1)
  const hasDetails = Boolean(renderRowDetails)
  useLayoutEffect(() => {
    const table = tableRef.current
    if (!hasDetails || !table) return
    // A colspan that includes display:none columns creates phantom columns in
    // a fixed table. Count the actual header cells at this container width.
    const measure = () => setDetailsColumns(Array.from(table.querySelectorAll('thead th'))
      .filter((cell) => window.getComputedStyle(cell).display !== 'none').length)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(table)
    return () => observer.disconnect()
  }, [hasDetails, columns])
  const body = (
    <table
      ref={tableRef}
      aria-label={embedded ? label : undefined}
      className={embedded ? 'w-full border-collapse text-xs' : 'admin-table w-full border-collapse'}
      data-layout={layout === 'fixed' ? 'fixed' : undefined}
      data-stack={stackBelowSm ? 'sm' : undefined}
      style={
        layout === 'fixed'
          ? {
              ...(minWidth ? { minWidth: `max(${minWidth}, 100%)` } : {}),
              tableLayout: 'fixed',
            }
          : minWidth ? { minWidth: `max(${minWidth}, 100%)` } : undefined
      }
    >
      {embedded ? null : <caption className="sr-only">{label}</caption>}
      <thead>
        <tr className={embedded ? undefined : 'border-b border-[color:var(--sep)]'}>
          {columns.map((column) => {
            const active = sort?.field === column.key
            const nextOrder: SortOrder = active && sort?.order === 'asc' ? 'desc' : 'asc'

            return (
              <th
                aria-sort={active ? (sort?.order === 'asc' ? 'ascending' : 'descending') : undefined}
                className={[
                  embedded
                    ? 'sticky top-0 truncate bg-[color:var(--panel)] px-2 py-1.5 text-left font-medium text-[color:var(--tx3)]'
                    : column.compact ? compactHeadCellClass : headCellClass,
                  column.align === 'right' ? 'text-right' : '',
                  hiddenClass(column),
                ]
                  .filter(Boolean)
                  .join(' ')}
                key={column.key}
                scope="col"
                style={column.width ? { width: column.width } : undefined}
              >
                {column.sortable && onSortChange ? (
                  <button
                    className="inline-flex items-center hover:text-[color:var(--tx)]"
                    onClick={() => onSortChange({ field: column.key, order: nextOrder })}
                    type="button"
                  >
                    <span className={column.headerSrOnly ? 'sr-only' : embedded ? undefined : 'text-sm font-medium text-[color:var(--tx2)]'}>
                      {column.header}
                    </span>
                    {active && sort ? <SortIndicator order={sort.order} /> : null}
                  </button>
                ) : (
                  <span className={column.headerSrOnly ? 'sr-only' : embedded ? undefined : 'text-sm font-medium text-[color:var(--tx2)]'}>
                    {column.header}
                  </span>
                )}
              </th>
            )
          })}
          {onRowClick && rowActionLabel ? (
            <th
              className={renderRowDetails ? compactHeadCellClass : headCellClass}
              scope="col"
              style={layout === 'fixed' ? { width: renderRowDetails ? '3.75rem' : ROW_ACTION_COLUMN_WIDTH } : undefined}
            >
              <span className="sr-only">{t('open')}</span>
            </th>
          ) : null}
        </tr>
      </thead>
      <tbody>
        {loading
          ? Array.from({ length: skeletonRows }, (_, rowIndex) => (
            <tr key={`skeleton-${rowIndex}`}>
              {columns.map((column) => (
                <td
                  className={[
                    embedded
                      ? 'max-w-[240px] truncate px-2 py-1.5 tabular-nums text-[color:var(--tx2)]'
                      : column.compact ? compactCellClass : cellClass,
                    hiddenClass(column),
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  key={column.key}
                >
                  <SkeletonBlock className="h-4 w-full" />
                </td>
              ))}
              {onRowClick && rowActionLabel ? <td className={cellClass}><SkeletonBlock className="ml-auto h-4 w-4" /></td> : null}
            </tr>
          ))
          : rows.length === 0 && emptyRow ? (
            <tr>
              <td className="px-4 py-12 text-center text-sm text-[color:var(--tx3)]" colSpan={columns.length + (onRowClick && rowActionLabel ? 1 : 0)}>
                {emptyRow}
              </td>
            </tr>
          ) : rows.map((row) => {
            const canOpen = Boolean(onRowClick && (!canOpenRow || canOpenRow(row)))
            const expanded = Boolean(renderRowDetails && isRowExpanded?.(row))
            const detailsId = `${disclosureId}-${encodeURIComponent(rowKey(row))}`
            const rowElement = (
              <tr
                className={[embedded ? 'border-t border-[color:var(--sep)]' : '', canOpen ? 'cursor-pointer' : '', rowClassName?.(row) ?? '']
                  .filter(Boolean)
                  .join(' ') || undefined}
                onFocus={canOpen && onRowPrewarm ? () => onRowPrewarm(row) : undefined}
                onPointerDown={canOpen && onRowPrewarm ? () => onRowPrewarm(row) : undefined}
                onClick={canOpen && onRowClick ? (event) => {
                  if (renderRowDetails && event.target instanceof Element
                    && event.target.closest('button, input, a, select, textarea, [role="switch"]')) return
                  onRowClick(row)
                } : undefined}
                onKeyDown={canOpen && onRowClick
                  ? (event) => {
                      if (event.target !== event.currentTarget) return
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        onRowClick(row)
                      }
                    }
                  : undefined}
                tabIndex={canOpen && !renderRowDetails ? 0 : undefined}
              >
                {columns.map((column, index) => (
                  <td
                    className={[
                      embedded
                        ? 'max-w-[240px] truncate px-2 py-1.5 tabular-nums text-[color:var(--tx2)]'
                        : column.compact ? compactCellClass : cellClass,
                      column.align === 'right' ? 'text-right tabular-nums' : '',
                      hiddenClass(column),
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    key={column.key}
                    title={column.title?.(row)}
                  >
                    {stackBelowSm && index > 0 && !column.headerSrOnly ? (
                      <span className="mb-1 block text-xs font-medium text-[color:var(--tx3)] sm:hidden">{column.header}</span>
                    ) : null}
                    {column.render(row)}
                  </td>
                ))}
                {onRowClick && rowActionLabel ? (
                  <td className={`${renderRowDetails ? compactCellClass : cellClass} text-right`}>
                    {canOpen ? <button
                      aria-label={rowActionLabel(row)}
                      aria-expanded={renderRowDetails ? expanded : undefined}
                      aria-controls={renderRowDetails ? detailsId : undefined}
                      className={[
                        'admin-table-row-open inline-flex items-center justify-center rounded text-[color:var(--tx3)]',
                        'hover:bg-[color:var(--main-hover)] hover:text-[color:var(--tx)]',
                        renderRowDetails ? 'h-11 w-11' : 'h-8 w-8',
                      ].join(' ')}
                      onClick={(event) => {
                        event.stopPropagation()
                        onRowClick(row)
                      }}
                      type="button"
                    >
                      <svg aria-hidden="true" className={`h-4 w-4 ${expanded ? 'rotate-90' : ''}`}
                        fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                        <path d="m9 18 6-6-6-6" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button> : null}
                  </td>
                ) : null}
              </tr>
            )
            return (
              <Fragment key={rowKey(row)}>
              {wrapRow ? wrapRow(row, rowElement) : rowElement}
              {renderRowDetails && expanded ? (
                <tr id={detailsId}>
                  <td className="px-4 py-4" colSpan={detailsColumns}>
                    {renderRowDetails(row)}
                  </td>
                </tr>
              ) : null}
              </Fragment>
            )
          })}
      </tbody>
    </table>
  )

  if (!loading && rows.length === 0 && empty) {
    // A bare sentence gets the shared empty frame, so "no rows yet" looks the
    // same under every table; a caller with its own composed state passes it.
    return typeof empty === 'string' ? <EmptyState>{empty}</EmptyState> : <>{empty}</>
  }

  return (
    <ExpandableTable
      // The frame is the width a narrow-hidden column and its fold both read.
      className={[
        embedded ? '' : columns.some((column) => column.hideWhenNarrow) ? 'admin-table-frame @container' : 'admin-table-frame',
        viewportClassName,
      ].filter(Boolean).join(' ')}
      expandable={expandable}
      label={label}
    >
      {body}
    </ExpandableTable>
  )
}
