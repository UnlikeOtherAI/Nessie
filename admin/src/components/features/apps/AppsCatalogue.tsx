import { appText } from '../../../i18n/apps'
import { Button } from '../../primitives/Button'
import { useCatalogueShelfPageSize } from '../../shared/catalogue/catalogue-grid'
import { EmptyState } from '../../shared/EmptyState'
import { AppCard } from './AppCard'
import { AppCategorySection } from './AppCategorySection'
import { AppFeaturedStrip } from './AppFeaturedStrip'
import { AppsToolbar } from './AppsToolbar'
import { CatalogueBrowse, useShelfExpansion } from './CatalogueChrome'
import { appFilterOptions, CATALOGUE_FOOTER_NUDGE } from './app-catalogue-view'
import { useAppCatalogue } from './useAppCatalogue'
import { searchResultsLabel } from './app-search'

type AppsCatalogueProps = {
  /** Opens "Add a custom app"; the page owns the dialog. */
  onAddCustomApp: () => void
  query: string
}

export const AppsCatalogue = ({ onAddCustomApp, query }: AppsCatalogueProps) => {
  const { isExpanded, toggleExpanded } = useShelfExpansion()
  const pageSize = useCatalogueShelfPageSize()
  const {
    activeCategory, setActiveCategory, filter, setFilter, response, sections, empty, emptyModel,
    isError, isPending, results, searching, truncation, matchTotal, shownQuery, shownFilter,
    flatInstalled, installedFlatShelf, featured, shelves,
  } = useAppCatalogue(query)

  return (
    <div className="min-w-0">
      <AppsToolbar
        activeCategory={activeCategory}
        filter={filter}
        filterOptions={appFilterOptions({
          installedCount: response?.installedCount ?? 0,
          totalCount: response?.totalCount ?? 0,
        })}
        onFilterChange={setFilter}
        onSelectCategory={setActiveCategory}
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
    </div>
  )
}
