import { PAGE_SIZE_OPTIONS } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { Select } from './FormControls'

/** The size lists open at; the largest at which one page needs no pager. */
const DEFAULT_VISIBLE_PAGE_SIZE = 25

export type PaginationFooterProps = {
  canNext: boolean
  canPrevious: boolean
  /** Spacing only — layout, page position and page-size control are shared. */
  className?: string
  /** Stack the position readout below the controls when a sidebar is narrow. */
  compact?: boolean
  /** The result range, for example “26–50 of 134”. */
  label: string
  onPageChange: (page: number) => void
  onPageSizeChange: (pageSize: number) => void
  /** Zero-based internally; the control always speaks one-based pages. */
  page: number
  /** Always at least one while a pager is shown. */
  pageCount: number
  pageSize: number
  maxPageSize?: number
  showPageSize?: boolean
  positionLabel?: string
}

/**
 * The one closing control for a paged list.
 *
 * It renders only when there is something to page. When it does, it states the
 * current page and page count, keeps the range label, and gives the same Items
 * per page selector. The component owns this contract
 * so a list cannot quietly regress to a bare Previous / Next pair.
 */
export const PaginationFooter = ({
  canNext,
  canPrevious,
  className,
  compact = false,
  label,
  onPageChange,
  onPageSizeChange,
  page,
  pageCount,
  pageSize,
  maxPageSize,
  showPageSize = true, positionLabel,
}: PaginationFooterProps) => {
  const { t } = useTranslation('common')
  // Nothing to page: every row is already on screen, so the strip would be two
  // dead buttons and "Page 1 of 1". It stays for a single page only while the
  // size is above the default, so a person who widened it can narrow it again.
  const singlePage = pageCount <= 1 && page === 0 && !canPrevious && !canNext
  if (singlePage && pageSize <= DEFAULT_VISIBLE_PAGE_SIZE) return null

  return (
    <div
      className={[
        compact
          ? 'flex flex-col items-stretch gap-2 border-t border-[color:var(--sep)] py-3'
          : 'flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-t border-[color:var(--sep)] py-3',
        className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div className={compact ? 'flex items-center justify-between gap-3' : 'flex items-center gap-3'}>
        <button
          aria-label={t('pagination.previousPage')}
          className="admin-button admin-button-secondary"
          disabled={!canPrevious}
          onClick={() => onPageChange(page - 1)}
          type="button"
        >
          {t('pagination.previous')}
        </button>
        {!compact ? (
          <span aria-live="polite" className="text-sm tabular-nums text-[color:var(--tx2)]">
            {positionLabel ?? t('pagination.pageOf', { page: page + 1, total: pageCount })}
          </span>
        ) : null}
        <button
          aria-label={t('pagination.nextPage')}
          className="admin-button admin-button-secondary"
          disabled={!canNext}
          onClick={() => onPageChange(page + 1)}
          type="button"
        >
          {t('pagination.next')}
        </button>
      </div>

      {compact ? (
        <span aria-live="polite" className="text-center text-sm tabular-nums text-[color:var(--tx2)]">
          {positionLabel ?? t('pagination.pageOf', { page: page + 1, total: pageCount })}
        </span>
      ) : null}

      <div className={compact
        ? 'flex flex-wrap items-center justify-between gap-x-4 gap-y-2'
        : 'flex flex-wrap items-center justify-end gap-x-4 gap-y-2'}
      >
        <span className="text-xs tabular-nums text-[color:var(--tx3)]">{label}</span>
        {showPageSize ? <label className="flex items-center gap-2 text-xs text-[color:var(--tx2)]">
          <span>{t('pagination.itemsPerPage')}</span>
          <Select
            aria-label={t('pagination.itemsPerPage')}
            onChange={(event) => onPageSizeChange(Number(event.target.value))}
            size="compact"
            value={pageSize}
          >
            {[...new Set([pageSize, ...PAGE_SIZE_OPTIONS])].sort((left, right) => left - right)
              .filter((size) => !maxPageSize || size <= maxPageSize)
              .map((size) => <option key={size} value={size}>{size}</option>)}
          </Select>
        </label> : null}
      </div>
    </div>
  )
}
