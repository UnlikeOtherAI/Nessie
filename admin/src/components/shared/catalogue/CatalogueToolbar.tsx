import type { ReactNode } from 'react'

type CatalogueToolbarProps = {
  /** The one filter strip, a `TabBar` with `role="radiogroup"` and `fullWidth`. */
  filter: ReactNode
  filterTestId: string
  /**
   * The bar's stacking class: above a tile's own controls, below a tooltip.
   * The caller's, because the App Store still carries its original literal
   * while the layer conversion is in flight; anything new passes a layer of
   * the scale (`z-[var(--layer-card)]`).
   */
  layerClass: string
  search: ReactNode
  /** The category narrowing, at the far right. */
  select: ReactNode
  testId: string
}

/**
 * The one bar that stays with a person down a store's page: search, a filter
 * strip, and the category dropdown at the far right. It sticks to the top so a
 * long shelf never leaves a person scrolling back up to change what they are
 * looking at. One row at lg and up; on a narrow screen it wraps, with the
 * dropdown going full-width rather than overflowing.
 */
export const CatalogueToolbar = ({
  filter,
  filterTestId,
  layerClass,
  search,
  select,
  testId,
}: CatalogueToolbarProps) => (
  <div
    className={[
      `catalogue-toolbar sticky top-0 ${layerClass} -mx-4 border-b border-[color:var(--line)]`,
      'bg-[color:var(--main)] px-4 py-3 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8',
    ].join(' ')}
    data-testid={testId}
  >
    <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
      <div className="flex items-center gap-3 lg:flex-1">
        {search}
      </div>
      <div className="w-full lg:w-auto lg:min-w-[14rem]" data-testid={filterTestId}>
        {filter}
      </div>
      {select}
    </div>
  </div>
)
