import { useAppShelfPages } from '../../../facades/apps/hooks'
import { appText } from '../../../i18n/apps'
import { AppCard } from './AppCard'
import { PagedCatalogueShelf } from './CatalogueChrome'
import {
  sectionOffersShowAll,
  sectionRemainingLabel,
  sectionToggleLabel,
  sectionVisibleApps,
  shelfKey,
  type AppShelfModel,
} from './app-catalogue-view'

type AppCategorySectionProps = {
  expanded: boolean
  installed: boolean
  onToggleExpanded: () => void
  pageSize: number
  section: AppShelfModel
  standalone?: boolean
}

export const appCategorySectionId = (category: string): string => `apps-category-${category}`

export const AppCategorySection = ({
  expanded,
  installed,
  onToggleExpanded,
  pageSize,
  section,
  standalone = false,
}: AppCategorySectionProps) => {
  const open = standalone || expanded
  const pages = useAppShelfPages({
    category: section.category,
    enabled: open && section.total > section.apps.length,
    installed,
  })
  const loaded = pages.data?.pages.flatMap((page) => page.apps) ?? []
  const visible = open && loaded.length > 0 ? loaded : sectionVisibleApps(section, pageSize, open)
  const key = shelfKey(section)

  return (
    <PagedCatalogueShelf
      errorLabel={appText('catalogue.loadShelfError', { category: section.label })}
      expanded={expanded}
      id={key}
      items={visible}
      label={section.label}
      loadingLabel={appText('catalogue.loading')}
      loadMoreLabel={sectionRemainingLabel(visible.length, section.total)}
      offersShowAll={sectionOffersShowAll(section, pageSize)}
      onToggleExpanded={onToggleExpanded}
      pages={pages}
      renderItem={(app) => <AppCard app={app} key={app.id} />}
      standalone={standalone}
      testIdPrefix="app-category"
      toggleLabel={sectionToggleLabel(section, expanded)}
      total={section.total}
    />
  )
}
