import type { AgentListingItemSummary } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { useAgentListingItems, useAgentListingItemText } from '../../../facades/agent-store/hooks'
import { Skeleton } from '../../primitives/Skeleton'
import { EmptyState } from '../../shared/EmptyState'
import { CatalogueReadError } from '../apps/CatalogueChrome'
import { ListingItemList } from './ListingItemList'
import { ListingItemReader } from './ListingItemReader'
import type { ListingGroup } from './listing-view'

const ItemText = ({ item, slug }: { item: AgentListingItemSummary; slug: string }) => {
  const { t } = useTranslation('agentStore')
  const text = useAgentListingItemText(slug, item.id)
  if (text.isError) {
    return <CatalogueReadError label={t('listing.itemLoadError')} onRetry={() => void text.refetch()} />
  }
  if (!text.data) return <Skeleton label={t('listing.itemLoading')} variant="detail" />
  return <ListingItemReader testId="listing-item-text" text={text.data.text} />
}

/**
 * What's inside — everything the agent will be given, readable before adding
 * it. What a person can add is what they can read first.
 */
export const ListingInsideTab = ({ group, itemId, slug }: {
  group: ListingGroup | null
  /** An item to open on, from a kept finding on the Checks tab. */
  itemId: string | null
  slug: string
}) => {
  const { t } = useTranslation('agentStore')
  const items = useAgentListingItems(slug)

  if (items.isError) {
    return <CatalogueReadError label={t('listing.insideLoadError')} onRetry={() => void items.refetch()}
      testId="listing-inside-error" />
  }
  if (!items.data) return <Skeleton variant="list" />
  if (items.data.items.length === 0) return <EmptyState>{t('listing.insideEmpty')}</EmptyState>

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4" data-testid="listing-inside">
      <p className="text-xs text-[color:var(--tx3)]">{t('listing.exactText')}</p>
      <ListingItemList
        initialGroup={group}
        initialItemId={itemId}
        items={items.data.items}
        // A different item to open on is a different reading: start it folded as the link asks.
        key={itemId ?? 'all'}
        renderBody={(item) => <ItemText item={item} slug={slug} />}
      />
    </div>
  )
}
