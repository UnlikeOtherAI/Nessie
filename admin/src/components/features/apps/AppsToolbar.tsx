import type { AppCategory } from '@nessie/schemas'
import { TabBar } from '../../primitives/TabBar'
import { CatalogueCategorySelect } from '../../shared/catalogue/CatalogueCategorySelect'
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
  onSelectCategory: (category: AppCategory | null) => void
  sections: readonly AppCategorySectionModel[]
}

export const AppsToolbar = ({
  activeCategory,
  filter,
  filterOptions,
  onFilterChange,
  onSelectCategory,
  sections,
}: AppsToolbarProps) => (
  <div className="mb-5 grid min-w-0 items-center gap-3 sm:flex sm:justify-between">
    <div data-testid="apps-filter">
      <TabBar
        ariaLabel={appText('catalogue.filter')}
        fullWidth
        items={filterOptions}
        onChange={onFilterChange}
        role="radiogroup"
        value={filter}
      />
    </div>
    <CatalogueCategorySelect
      activeCategory={activeCategory}
      ariaLabel={appText('catalogue.filterCategory')}
      onSelect={onSelectCategory}
      options={appCategoryOptions(sections)}
      testIdPrefix="apps"
    />
  </div>
)
