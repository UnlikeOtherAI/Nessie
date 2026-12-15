import type { AgentStoreAudienceFilter } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { useAgentStoreShelfPages } from '../../../facades/agent-store/hooks'
import { PagedCatalogueShelf } from '../apps/CatalogueChrome'
import { AgentListingCard } from './AgentListingCard'
import {
  shelfOffersShowAll,
  shelfVisibleListings,
  type AgentStoreShelfModel,
} from './agent-store-view'

type AgentStoreShelfProps = {
  audience: AgentStoreAudienceFilter
  expanded: boolean
  onToggleExpanded: () => void
  pageSize: number
  shelf: AgentStoreShelfModel
  standalone: boolean
}

export const agentStoreShelfId = (category: string): string => `agent-store-category-${category}`

export const AgentStoreShelf = ({
  audience,
  expanded,
  onToggleExpanded,
  pageSize,
  shelf,
  standalone,
}: AgentStoreShelfProps) => {
  const { t } = useTranslation('agentStore')
  const open = standalone || expanded
  const pages = useAgentStoreShelfPages({
    audience,
    category: shelf.category,
    enabled: open && shelf.total > shelf.listings.length,
  })
  const loaded = pages.data?.pages.flatMap((page) => page.listings) ?? []
  const visible = open && loaded.length > 0 ? loaded : shelfVisibleListings(shelf, pageSize, open)
  const label = t(`category.${shelf.category}`)

  return (
    <PagedCatalogueShelf
      errorLabel={t('store.loadShelfError', { category: label })}
      expanded={expanded}
      id={shelf.category}
      items={visible}
      label={label}
      loadingLabel={t('store.loading')}
      loadMoreLabel={t('store.loadMore', { count: Math.max(0, shelf.total - visible.length) })}
      offersShowAll={shelfOffersShowAll(shelf, pageSize)}
      onToggleExpanded={onToggleExpanded}
      pages={pages}
      renderItem={(listing) => <AgentListingCard key={listing.id} listing={listing} />}
      standalone={standalone}
      testIdPrefix="agent-store-shelf"
      toggleLabel={expanded ? t('store.showLess') : t('store.showAll', { count: shelf.total })}
      total={shelf.total}
    />
  )
}
