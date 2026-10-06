import type { AppCategory } from '@nessie/schemas'
import { TabBar } from '../../primitives/TabBar'
import { CatalogueCategorySelect } from '../../shared/catalogue/CatalogueCategorySelect'
import { CatalogueSearchInput } from '../../shared/catalogue/CatalogueSearchInput'
import { CatalogueToolbar } from '../../shared/catalogue/CatalogueToolbar'
import {
  appCategoryOptions,
  type AppCategorySectionModel,
  type AppFilter,
  type AppFilterOption,
} from './app-catalogue-view'
import { appText } from '../../../i18n/apps'

type AppsToolbarProps = {
  activeCategory: AppCategory | null
  filter: AppFilter
  filterOptions: AppFilterOption[]
  onFilterChange: (filter: AppFilter) => void
  onQueryChange: (query: string) => void
  onSelectCategory: (category: AppCategory | null) => void
  query: string
  sections: readonly AppCategorySectionModel[]
}

// Apps' words and counts in the store's one toolbar: search, the All/Installed
// filter, and the category dropdown at the far right.
export const AppsToolbar = ({
  activeCategory,
  filter,
  filterOptions,
  onFilterChange,
  onQueryChange,
  onSelectCategory,
  query,
  sections,
}: AppsToolbarProps) => (
  <CatalogueToolbar
    filter={(
      <TabBar
        ariaLabel={appText('catalogue.filter')}
        fullWidth
        items={filterOptions}
        onChange={onFilterChange}
        role="radiogroup"
        value={filter}
      />
    )}
    filterTestId="apps-filter"
    layerClass="z-20"
    search={(
      <CatalogueSearchInput
        ariaLabel={appText('catalogue.search')}
        clearLabel={appText('catalogue.clearSearch')}
        onChange={onQueryChange}
        placeholder={appText('catalogue.searchPlaceholder')}
        testIdPrefix="apps"
        value={query}
      />
    )}
    select={(
      <CatalogueCategorySelect
        activeCategory={activeCategory}
        ariaLabel={appText('catalogue.filterCategory')}
        onSelect={onSelectCategory}
        options={appCategoryOptions(sections)}
        testIdPrefix="apps"
      />
    )}
    testId="apps-toolbar"
  />
)
