import type { AppCategory } from '@nessie/schemas'
import { useMemo, useState } from 'react'
import { useApps } from '../../../facades/apps/hooks'
import { useDebouncedValue } from '../../../hooks/useDebouncedValue'
import { appText } from '../../../i18n/apps'
import { useTabParam } from '../../../navigation/useTabParam'
import { Button } from '../../primitives/Button'
import { useAdminContentFrame } from '../../shared/AdminContentFrame'
import { useCatalogueShelfPageSize } from '../../shared/catalogue/catalogue-grid'
import { EmptyState } from '../../shared/EmptyState'
import { AppCard } from './AppCard'
import { AppCategorySection } from './AppCategorySection'
import { AppFeaturedStrip } from './AppFeaturedStrip'
import { AppsToolbar } from './AppsToolbar'
import { CatalogueBrowse, useShelfExpansion } from './CatalogueChrome'
import {
  APP_FILTER_ORDER,
  CATALOGUE_FOOTER_NUDGE,
  appFilterOptions,
  buildCategorySections,
  catalogueEmptyMessage,
  catalogueMatchTotal,
  filterApps,
  installedShelf,
  readStoredAppFilter,
  searchTruncationNote,
  visibleShelves,
  writeStoredAppFilter,
  type AppFilter,
} from './app-catalogue-view'
import { describeSearchResults, isAppSearchActive, searchResultsLabel } from './app-search'

type AppsCatalogueProps = {
  /** Opens "Add a custom app"; the page owns the dialog. */
  onAddCustomApp: () => void
}

export const AppsCatalogue = ({ onAddCustomApp }: AppsCatalogueProps) => {
  const { SectionLinks } = useAdminContentFrame()
  const [query, setQuery] = useState('')
  const { isExpanded, toggleExpanded } = useShelfExpansion()
  const [activeCategory, setActiveCategory] = useState<AppCategory | null>(null)
  const [storedFilter, setStoredFilter] = useState(readStoredAppFilter)

  const debouncedQuery = useDebouncedValue(query, 150)
  const [filter, selectFilter] = useTabParam('filter', APP_FILTER_ORDER, storedFilter)
  const { data, isError, isPending } = useApps({
    category: activeCategory ?? undefined,
    installed: filter === 'installed',
    query: isAppSearchActive(debouncedQuery) ? debouncedQuery : undefined,
  })
  const pageSize = useCatalogueShelfPageSize()

  const response = data?.response
  const shownQuery = data?.applied.query ?? ''
  const shownFilter: AppFilter = data?.applied.installed === true ? 'installed' : 'all'
  const searching = isAppSearchActive(shownQuery)

  const results = useMemo(
    () => (searching ? describeSearchResults(response?.apps ?? [], shownQuery) : []),
    [response, searching, shownQuery],
  )
  const sections = useMemo(
    () => (searching ? [] : buildCategorySections(response?.apps ?? [], response?.categories ?? [])),
    [response, searching],
  )
  const shelves = useMemo(() => visibleShelves(sections, activeCategory), [sections, activeCategory])
  const featured = useMemo(
    () => (searching || activeCategory || shownFilter === 'installed' ? [] : filterApps(response?.featured ?? [], shownFilter)),
    [response, shownFilter, searching, activeCategory],
  )
  const installedFlatShelf = useMemo(
    () => installedShelf(response?.apps ?? [], response?.installedCount ?? 0),
    [response],
  )
  const flatInstalled = shownFilter === 'installed' && activeCategory === null
  const matchTotal = catalogueMatchTotal(response?.categories ?? [])

  const setFilter = (next: AppFilter) => {
    writeStoredAppFilter(next)
    setStoredFilter(next)
    selectFilter(next)
  }

  const empty = searching
    ? results.length === 0
    : flatInstalled
      ? installedFlatShelf.apps.length === 0
      : shelves.length === 0
  const emptyModel = catalogueEmptyMessage({
    filter: shownFilter,
    query: shownQuery,
    totalCount: response?.totalCount ?? 0,
  })
  const truncation = searchTruncationNote(results.length, matchTotal)

  return (
    <div className="admin-page-body admin-content-page-body min-h-0 flex-1 overflow-y-auto bg-[color:var(--main)] px-0 py-6">
      <div className="w-full">
        <AppsToolbar
          activeCategory={activeCategory}
          filter={filter}
          filterOptions={appFilterOptions({
            installedCount: response?.installedCount ?? 0,
            totalCount: response?.totalCount ?? 0,
          })}
          onFilterChange={setFilter}
          onQueryChange={setQuery}
          onSelectCategory={setActiveCategory}
          query={query}
          sections={sections}
        />

        <CatalogueBrowse
          empty={empty}
          emptyContent={(
            <EmptyState>
              <p>{emptyModel.message}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {emptyModel.actions.map((action, index) => (
                  <Button
                    data-testid={`apps-empty-${action.id}`}
                    key={action.id}
                    onClick={action.id === 'browse-all' ? () => setFilter('all') : onAddCustomApp}
                    variant={index === 0 ? 'primary' : 'secondary'}
                  >
                    {action.label}
                  </Button>
                ))}
              </div>
            </EmptyState>
          )}
          emptyTestId="apps-empty"
          errorLabel={appText('catalogue.loadError')}
          isError={isError}
          isPending={isPending}
          searchCappedLabel={truncation}
          searchCappedTestId="apps-search-capped"
          searchGrid={results.map((result) => (
            <AppCard app={result.app} key={result.app.id} provenance={result.provenance} query={shownQuery} />
          ))}
          searching={searching}
          searchResultsLabel={searchResultsLabel(matchTotal, shownQuery)}
          searchResultsTestId="apps-search-results"
        >
          {flatInstalled ? (
            <AppCategorySection
              expanded
              installed
              onToggleExpanded={() => {}}
              pageSize={pageSize}
              section={installedFlatShelf}
              standalone
            />
          ) : (
            <>
              <AppFeaturedStrip apps={featured} />
              {shelves.map((section) => (
                <AppCategorySection
                  expanded={isExpanded(section.category)}
                  installed={shownFilter === 'installed'}
                  key={section.category}
                  onToggleExpanded={() => toggleExpanded(section.category)}
                  pageSize={pageSize}
                  section={section}
                  standalone={activeCategory !== null}
                />
              ))}
            </>
          )}
        </CatalogueBrowse>

        {empty ? null : (
          <div className="mt-10" data-testid="apps-footer-nudge">
            <EmptyState>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span>{CATALOGUE_FOOTER_NUDGE.message}</span>
                <Button data-testid="apps-footer-add-custom" onClick={onAddCustomApp} variant="secondary">
                  {CATALOGUE_FOOTER_NUDGE.actionLabel}
                </Button>
              </div>
            </EmptyState>
          </div>
        )}
        <SectionLinks pathname="/admin/apps" />
      </div>
    </div>
  )
}
