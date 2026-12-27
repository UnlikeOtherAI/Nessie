import { useCallback, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../primitives/Button'
import { Notice } from '../../primitives/Notice'
import { Skeleton } from '../../primitives/Skeleton'
import { CATALOGUE_GRID_CLASS } from '../../shared/catalogue/catalogue-grid'
import { CatalogueShelf } from '../../shared/catalogue/CatalogueShelf'
import { EmptyState } from '../../shared/EmptyState'

/** Shared expanded/collapsed shelf state for category-based catalogues. */
export const useShelfExpansion = () => {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const isExpanded = useCallback((key: string) => expanded[key] === true, [expanded])
  const toggleExpanded = useCallback(
    (key: string) => setExpanded((current) => ({ ...current, [key]: current[key] !== true })),
    [],
  )
  return { isExpanded, toggleExpanded }
}

export const CatalogueReadError = ({ className, label, onRetry, testId }: {
  className?: string
  label: string
  onRetry?: () => void
  testId?: string
}) => {
  const { t } = useTranslation('common')
  return (
    <Notice className={className} data-testid={testId} role="alert" tone="danger">
      {label}
      {onRetry ? <Button className="ms-2" compact onClick={onRetry}>{t('retry')}</Button> : null}
    </Notice>
  )
}

/**
 * Shared loading / error / empty / search-results / shelves body used by both
 * `AppsCatalogue` and `AgentStoreCatalogue`.
 */
export const CatalogueBrowse = ({
  children,
  empty,
  emptyContent,
  emptyTestId,
  errorLabel,
  errorTestId,
  isError,
  isPending,
  onRetry,
  searchBeforeGrid,
  searchCappedLabel,
  searchCappedTestId,
  searchGrid,
  searchHasResults = true,
  searching,
  searchResultsLabel,
  searchResultsTestId,
}: {
  children: ReactNode
  empty: boolean
  emptyContent: ReactNode
  emptyTestId: string
  errorLabel: string
  errorTestId?: string
  isError: boolean
  isPending: boolean
  onRetry?: () => void
  searchBeforeGrid?: ReactNode
  searchCappedLabel?: string | null
  searchCappedTestId: string
  searchGrid: ReactNode
  searchHasResults?: boolean
  searching: boolean
  searchResultsLabel: string
  searchResultsTestId: string
}) => {
  if (isPending) return <Skeleton className="mt-10" variant="board" />
  if (isError) {
    return <CatalogueReadError className="mt-8" label={errorLabel} onRetry={onRetry} testId={errorTestId} />
  }
  if (empty) {
    return (
      <div className="mt-8" data-testid={emptyTestId}>
        {emptyContent}
      </div>
    )
  }
  if (searching) {
    return (
      <>
        {searchBeforeGrid}
        {searchHasResults ? (
          <div className="mt-6" data-testid={searchResultsTestId}>
            <div className="mb-4">
              <p className="text-sm text-[color:var(--tx3)]">{searchResultsLabel}</p>
              {searchCappedLabel ? (
                <p className="mt-1 text-xs text-[color:var(--tx3)]" data-testid={searchCappedTestId}>
                  {searchCappedLabel}
                </p>
              ) : null}
            </div>
            <div className={CATALOGUE_GRID_CLASS}>{searchGrid}</div>
          </div>
        ) : null}
      </>
    )
  }
  return <>{children}</>
}

/**
 * Shared detail-page hero card frame used by `AppDetailHero` and
 * `AgentListingHero`.
 */
export const CatalogueHero = ({
  badges,
  children,
  description,
  descriptionClassName,
  leading,
  stackOnMobile = false,
  subtitle,
  testId,
  title,
}: {
  badges?: ReactNode
  children?: ReactNode
  description: ReactNode
  descriptionClassName?: string
  leading: ReactNode
  stackOnMobile?: boolean
  subtitle?: ReactNode
  testId: string
  title: string
}) => (
  <section
    className="rounded-[var(--radius-xl)] border border-[color:var(--line)] bg-[color:var(--panel)] p-6 sm:p-8"
    data-testid={testId}
  >
    <div className={['flex min-w-0 gap-4 sm:gap-5', stackOnMobile ? 'flex-col sm:flex-row' : ''].filter(Boolean).join(' ')}>
      {leading}
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="min-w-0 text-2xl font-semibold text-[color:var(--tx)]">{title}</h2>
          {badges}
        </div>
        {subtitle}
        <p
          className={[
            'mt-2 max-w-2xl border-t border-[color:var(--sep)] pt-4',
            'text-sm leading-6 text-[color:var(--tx2)]',
            descriptionClassName ?? '',
          ].filter(Boolean).join(' ')}
        >
          {description}
        </p>
        {children}
      </div>
    </div>
  </section>
)

export { EmptyState as CatalogueEmptyState }

type ShelfPagesQuery = {
  fetchNextPage: () => unknown
  hasNextPage?: boolean
  isError: boolean
  isFetchingNextPage: boolean
}

/**
 * Shared paginated shelf wrapper over {@link CatalogueShelf} unifying
 * `AppCategorySection` and `AgentStoreShelf`.
 */
export const PagedCatalogueShelf = <TItem,>({
  errorLabel,
  expanded,
  id,
  items,
  label,
  loadMoreLabel,
  loadingLabel,
  offersShowAll,
  onToggleExpanded,
  pages,
  renderItem,
  standalone,
  testIdPrefix,
  toggleLabel,
  total,
}: {
  errorLabel: string
  expanded: boolean
  id: string
  items: readonly TItem[]
  label: string
  loadMoreLabel: string
  loadingLabel: string
  offersShowAll: boolean
  onToggleExpanded: () => void
  pages: ShelfPagesQuery
  renderItem: (item: TItem) => ReactNode
  standalone: boolean
  testIdPrefix: string
  toggleLabel: string
  total: number
}) => {
  const open = standalone || expanded
  return (
    <CatalogueShelf
      errorMessage={open && pages.isError ? errorLabel : null}
      errorTestId={`${testIdPrefix}-error-${id}`}
      heading={standalone ? null : {
        label,
        toggle: offersShowAll ? {
          label: toggleLabel,
          onToggle: onToggleExpanded,
          testId: `${testIdPrefix}-toggle-${id}`,
        } : null,
        total,
      }}
      id={`${testIdPrefix === 'app-category' ? 'apps' : 'agent-store'}-category-${id}`}
      loadMore={open && pages.hasNextPage ? {
        disabled: pages.isFetchingNextPage,
        label: pages.isFetchingNextPage ? loadingLabel : loadMoreLabel,
        onLoadMore: () => void pages.fetchNextPage(),
        testId: `${testIdPrefix}-load-more-${id}`,
      } : null}
      testId={`${testIdPrefix === 'app-category' ? 'app-category-section' : 'agent-store-shelf'}-${id}`}
    >
      {items.map(renderItem)}
    </CatalogueShelf>
  )
}
