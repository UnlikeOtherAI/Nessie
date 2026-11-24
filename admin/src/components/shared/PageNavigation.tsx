import { Icon } from '../primitives/icons'
import { useTranslation } from 'react-i18next'

export type PageNavigationProps = {
  page: number
  pageCount: number
  onPageChange: (page: number) => void
  canPrevious?: boolean
  canNext?: boolean
  positionLabel?: string
  layout?: 'inline' | 'stacked' | 'icons'
}

/** Zero-based pages. Cursor-backed lists supply the two directions independently. */
export const PageNavigation = ({
  page, pageCount, onPageChange, canPrevious = page > 0, canNext = page + 1 < pageCount,
  positionLabel, layout = 'inline',
}: PageNavigationProps) => {
  const { t } = useTranslation('common')
  const icons = layout === 'icons'
  const stacked = layout === 'stacked'
  const buttonClass = 'admin-button admin-button-secondary' + (icons ? ' admin-button-compact' : '')
  const position = (
    <span aria-live="polite" className={icons
      ? 'ml-1 text-xs tabular-nums text-[color:var(--tx3)]'
      : 'text-center text-sm tabular-nums text-[color:var(--tx2)]'}>
      {positionLabel ?? t('pagination.pageOf', { page: page + 1, total: pageCount })}
    </span>
  )
  return <>
    <div className={stacked ? 'flex items-center justify-between gap-3' : icons ? 'flex items-center gap-1.5' : 'flex items-center gap-3'}>
      <button aria-label={t('pagination.previousPage')} className={buttonClass} disabled={!canPrevious}
        onClick={() => onPageChange(page - 1)} type="button">
        {icons ? <Icon name="chevronLeft" /> : t('pagination.previous')}
      </button>
      {!stacked && !icons && position}
      <button aria-label={t('pagination.nextPage')} className={buttonClass} disabled={!canNext}
        onClick={() => onPageChange(page + 1)} type="button">
        {icons ? <Icon name="chevronRight" /> : t('pagination.next')}
      </button>
      {icons && position}
    </div>
    {stacked && position}
  </>
}
