import type { ReactNode } from 'react'
import { PageNavigation } from '../../../shared/PageNavigation'

/**
 * One Dashboard card: a titled panel with its controls on the title row and an
 * optional footer. Cards sit side by side and never inside one another.
 */
export const DashboardCard = ({
  children, controls, footer, labelId, title,
}: {
  children: ReactNode
  controls?: ReactNode
  footer?: ReactNode
  labelId: string
  title: string
}) => (
  <section aria-labelledby={labelId} className="admin-card flex min-w-0 flex-col p-4">
    <div className="flex min-h-[30px] flex-wrap items-center justify-between gap-2">
      <h2 className="text-[15px] font-semibold text-[color:var(--tx)]" id={labelId}>{title}</h2>
      {controls ? <div className="flex flex-wrap items-center gap-2">{controls}</div> : null}
    </div>
    {children}
    {footer ? (
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-[color:var(--sep)] pt-3">
        {footer}
      </div>
    ) : null}
  </section>
)

/**
 * The card pager: ‹ › and "Page 1 of 30". A card is a five-row preview, and
 * its full, paged list is the queue its View all opens; so it offers no
 * page-size choice of its own. One page needs no pager, so it draws nothing.
 */
export const DashboardPager = ({ onPage, page, pageCount }: {
  onPage: (page: number) => void
  page: number
  pageCount: number
}) => {
  if (pageCount <= 1) return null
  return <PageNavigation layout="icons" page={page - 1} pageCount={pageCount} onPageChange={(next) => onPage(next + 1)} />
}
