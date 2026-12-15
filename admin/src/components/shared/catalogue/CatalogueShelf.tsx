import type { ReactNode } from 'react'
import { CATALOGUE_GRID_CLASS } from './catalogue-grid'

type CatalogueShelfProps = {
  /** The cards, already narrowed to what this shelf shows. */
  children: ReactNode
  /** Said under the grid when a page of the shelf failed to load. */
  errorMessage: string | null
  errorTestId: string
  /**
   * The shelf's own heading and its "Show all" toggle. Null when the shelf
   * *is* the page — narrowed to one category, or a flat list — where the
   * control directly above already names it and collapsing the only thing on
   * the page back to two rows is not a move anybody wants.
   */
  heading: {
    label: string
    /** The server's total for this shelf, never the length of what arrived. */
    total: number
    toggle: { label: string; onToggle: () => void; testId: string } | null
  } | null
  id: string
  /** "Load more", while the server says pages remain. */
  loadMore: { disabled: boolean; label: string; onLoadMore: () => void; testId: string } | null
  testId: string
}

/**
 * One shelf of a store: a heading with the server's count, two rows of cards,
 * "Show all" in place and "Load more" beneath.
 *
 * "Show all" expands **in place** rather than navigating: a person comparing
 * three shelves should never lose the other two to see the rest of one. The
 * shelf owns no data — its caller pages it — so the App Store and the Agent
 * Store each bring their own records and their own card.
 */
export const CatalogueShelf = ({
  children,
  errorMessage,
  errorTestId,
  heading,
  id,
  loadMore,
  testId,
}: CatalogueShelfProps) => (
  <section
    // The sticky bar sits over the top of the page, and it is taller on
    // phone where the filter row stacks under the search field.
    className={heading ? 'mt-10 scroll-mt-32 lg:scroll-mt-20' : 'mt-6'}
    data-testid={testId}
    id={id}
  >
    {heading ? (
      <div className="mb-4 flex items-baseline justify-between gap-4">
        <h2 className="flex items-baseline gap-2 text-base font-semibold text-[color:var(--tx)]">
          {heading.label}
          <span className="text-sm font-normal text-[color:var(--tx3)]">
            ({heading.total})
          </span>
        </h2>
        {heading.toggle ? (
          <button
            className="text-[color:var(--accent)] hover:text-[color:var(--accent-hover)]"
            data-testid={heading.toggle.testId}
            onClick={heading.toggle.onToggle}
            type="button"
          >
            <span className="text-xs font-medium">{heading.toggle.label}</span>
          </button>
        ) : null}
      </div>
    ) : null}
    <div className={CATALOGUE_GRID_CLASS}>
      {children}
    </div>
    {loadMore ? (
      <div className="mt-4 flex justify-center">
        <button
          className="admin-button admin-button-secondary"
          data-testid={loadMore.testId}
          disabled={loadMore.disabled}
          onClick={loadMore.onLoadMore}
          type="button"
        >
          {loadMore.label}
        </button>
      </div>
    ) : null}
    {errorMessage ? (
      <p
        className="mt-4 text-center text-sm text-[color:var(--danger-text)]"
        data-testid={errorTestId}
        role="alert"
      >
        {errorMessage}
      </p>
    ) : null}
  </section>
)
