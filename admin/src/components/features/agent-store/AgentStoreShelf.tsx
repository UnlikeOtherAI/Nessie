import type { AgentStoreAudienceFilter } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { useAgentStoreShelfPages } from '../../../facades/agent-store/hooks'
import { CatalogueShelf } from '../../shared/catalogue/CatalogueShelf'
import { AgentListingCard } from './AgentListingCard'
import {
  shelfOffersShowAll,
  shelfVisibleListings,
  type AgentStoreShelfModel,
} from './agent-store-view'

type AgentStoreShelfProps = {
  /** The narrowing the page is under, so a page fetch asks the same question. */
  audience: AgentStoreAudienceFilter
  expanded: boolean
  onToggleExpanded: () => void
  pageSize: number
  shelf: AgentStoreShelfModel
  /** This shelf is the page — the toolbar is narrowed to its category. */
  standalone: boolean
}

export const agentStoreShelfId = (category: string): string => `agent-store-category-${category}`

/**
 * One category of the store, two rows deep until somebody asks for the rest.
 * The shelf itself is the shared one; this brings the listings, their paging
 * and the store's words.
 */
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
  const partial = shelf.total > shelf.listings.length
  const pages = useAgentStoreShelfPages({ audience, category: shelf.category, enabled: open && partial })
  const loaded = pages.data?.pages.flatMap((page) => page.listings) ?? []
  // Until the first page lands the shelf stays on screen: replacing it with a
  // spinner would make "Show all" read as "clear the section".
  const visible = open && loaded.length > 0 ? loaded : shelfVisibleListings(shelf, pageSize, open)
  const label = t(`category.${shelf.category}`)

  return (
    <CatalogueShelf
      errorMessage={open && pages.isError ? t('store.loadShelfError', { category: label }) : null}
      errorTestId={`agent-store-shelf-error-${shelf.category}`}
      heading={standalone ? null : {
        label,
        toggle: shelfOffersShowAll(shelf, pageSize)
          ? {
            label: expanded ? t('store.showLess') : t('store.showAll', { count: shelf.total }),
            onToggle: onToggleExpanded,
            testId: `agent-store-shelf-toggle-${shelf.category}`,
          }
          : null,
        total: shelf.total,
      }}
      id={agentStoreShelfId(shelf.category)}
      loadMore={open && pages.hasNextPage ? {
        disabled: pages.isFetchingNextPage,
        label: pages.isFetchingNextPage
          ? t('store.loading')
          : t('store.loadMore', { count: Math.max(0, shelf.total - visible.length) }),
        onLoadMore: () => void pages.fetchNextPage(),
        testId: `agent-store-shelf-load-more-${shelf.category}`,
      } : null}
      testId={`agent-store-shelf-${shelf.category}`}
    >
      {visible.map((listing) => (
        <AgentListingCard key={listing.id} listing={listing} />
      ))}
    </CatalogueShelf>
  )
}
