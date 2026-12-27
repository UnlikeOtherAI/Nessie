import type {
  AgentStoreAudienceFilter,
  AgentStoreCategory,
  AgentStoreListResponse,
} from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { TabBar } from '../../primitives/TabBar'
import {
  ALL_CATEGORIES_VALUE,
  CatalogueCategorySelect,
  type CatalogueCategoryOption,
} from '../../shared/catalogue/CatalogueCategorySelect'
import { CatalogueSearchInput } from '../../shared/catalogue/CatalogueSearchInput'
import { CatalogueToolbar } from '../../shared/catalogue/CatalogueToolbar'
import { AGENT_STORE_AUDIENCE_ORDER, type AgentStoreShelfModel } from './agent-store-view'

type AgentStoreToolbarProps = {
  activeCategory: AgentStoreCategory | null
  audience: AgentStoreAudienceFilter
  audienceCounts: AgentStoreListResponse['audienceCounts'] | null
  onAudienceChange: (audience: AgentStoreAudienceFilter) => void
  onQueryChange: (query: string) => void
  onSelectCategory: (category: AgentStoreCategory | null) => void
  query: string
  shelves: readonly AgentStoreShelfModel[]
}

/**
 * The store's words and counts in the shared sticky toolbar: search, who
 * published, and the category. All three narrow on the server.
 */
export const AgentStoreToolbar = ({
  activeCategory,
  audience,
  audienceCounts,
  onAudienceChange,
  onQueryChange,
  onSelectCategory,
  query,
  shelves,
}: AgentStoreToolbarProps) => {
  const { t } = useTranslation('agentStore')
  const audienceLabel: Record<AgentStoreAudienceFilter, string> = {
    all: t('store.audienceAll'),
    global: t('store.audienceGlobal'),
    organization: t('store.audienceOrganization'),
    team: t('store.audienceTeam'),
  }
  const categories: CatalogueCategoryOption<AgentStoreCategory>[] = [
    { label: t('store.allCategories'), value: ALL_CATEGORIES_VALUE },
    ...shelves.map((shelf) => ({
      label: `${t(`category.${shelf.category}`)} (${shelf.total})`,
      value: shelf.category,
    })),
  ]
  // An empty or failed read can omit the current category. Keep the real
  // selection visible so it can still be cleared or retried.
  if (activeCategory && !categories.some((option) => option.value === activeCategory)) {
    categories.push({ label: t(`category.${activeCategory}`), value: activeCategory })
  }

  return (
    <CatalogueToolbar
      filter={(
        <TabBar
          ariaLabel={t('store.audienceLabel')}
          fullWidth
          items={AGENT_STORE_AUDIENCE_ORDER.map((value) => ({
            ...(audienceCounts ? { count: audienceCounts[value] } : {}),
            label: audienceLabel[value],
            value,
          }))}
          onChange={onAudienceChange}
          role="radiogroup"
          value={audience}
        />
      )}
      filterTestId="agent-store-audience"
      layerClass="z-[var(--layer-card)]"
      search={(
        <CatalogueSearchInput
          ariaLabel={t('store.search')}
          clearLabel={t('store.clearSearch')}
          onChange={onQueryChange}
          placeholder={t('store.searchPlaceholder')}
          testIdPrefix="agent-store"
          value={query}
        />
      )}
      select={(
        <CatalogueCategorySelect
          activeCategory={activeCategory}
          ariaLabel={t('store.categoryLabel')}
          onSelect={onSelectCategory}
          options={categories}
          testIdPrefix="agent-store"
        />
      )}
      testId="agent-store-toolbar"
    />
  )
}
