import type { AgentListingSummary, AgentStoreAudienceFilter, AgentStoreCategory } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAgentStoreSearchPages } from '../../../facades/agent-store/hooks'
import { CatalogueShelf } from '../../shared/catalogue/CatalogueShelf'
import { AgentListingCard } from './AgentListingCard'

type AgentStoreSearchResultsProps = {
  audience: AgentStoreAudienceFilter
  category?: AgentStoreCategory
  /** The first page of ranked matches, from the catalogue read. */
  first: readonly AgentListingSummary[]
  /** The server's match count over every page. */
  total: number
  query: string
}

/**
 * Search results as one flat shelf: the first page of ranked matches, and the
 * shelf's own "Load more" for the rest, a page at a time from the server.
 */
export const AgentStoreSearchResults = ({ audience, category, first, query, total }: AgentStoreSearchResultsProps) => {
  const { t } = useTranslation('agentStore')
  const [more, setMore] = useState(false)
  const pages = useAgentStoreSearchPages({
    audience, ...(category ? { category } : {}), enabled: more, from: first.length, query, total,
  })
  const rest = more ? pages.data?.pages.flatMap((page) => page.listings) ?? [] : []
  const shown = [...first, ...rest]
  const remaining = Math.max(0, total - shown.length)
  const offersMore = more ? pages.hasNextPage : remaining > 0
  const loading = more && (pages.isPending || pages.isFetchingNextPage)

  return (
    <CatalogueShelf
      errorMessage={more && pages.isError ? t('store.loadError') : null}
      errorTestId="agent-store-search-error"
      heading={null}
      id="agent-store-search-shelf"
      loadMore={offersMore ? {
        disabled: loading,
        label: loading ? t('store.loading') : t('store.loadMore', { count: remaining }),
        onLoadMore: () => { if (more) void pages.fetchNextPage(); else setMore(true) },
        testId: 'agent-store-search-load-more',
      } : null}
      testId="agent-store-search-shelf"
    >
      {shown.map((listing) => (
        <AgentListingCard key={listing.id} listing={listing} query={query} />
      ))}
    </CatalogueShelf>
  )
}
