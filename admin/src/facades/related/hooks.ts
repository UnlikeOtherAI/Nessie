import { useInfiniteQuery } from '@tanstack/react-query'
import {
  EntityRelatedResponseSchema, type EntityCard, type EntityRef, type RelatedGroup,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { relatedKeys } from './keys'

/** What a panel draws for one group: the cards so far, whether more exist, and how the read ended. */
export type RelatedGroupView = {
  groupId: string
  /** The first page's answer; absent while it loads. */
  first: RelatedGroup | undefined
  cards: EntityCard[]
  more: boolean
  isLoading: boolean
  isError: boolean
  isFetchingMore: boolean
  fetchMore: () => void
}

/**
 * One group of one thing, a page at a time, read from `GET /api/v1/messaging/related`: the
 * facade every Related placement shares. The server answers per viewer and
 * never counts, so the only thing this layer knows about "more" is the
 * server's own `next`, handed back unchanged.
 */
export const useRelatedGroup = (seed: EntityRef, groupId: string): RelatedGroupView => {
  const client = useApiClient()
  const query = useInfiniteQuery({
    // Another thing's relations are not this thing's, and may name rows its viewer never read.
    placeholderData: undefined,
    queryKey: relatedKeys.group(seed.kind, seed.id, groupId),
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ kind: seed.kind, id: seed.id, links: groupId })
      if (pageParam) params.set('cursor', pageParam)
      const response = EntityRelatedResponseSchema.parse(await client.get(`/api/v1/messaging/related?${params}`))
      return response.groups[0]
    },
    getNextPageParam: (last) => (last?.state === 'found' ? last.next : null),
    // A thing that may not be read is a refusal, never a retry storm.
    retry: false,
  })
  const pages = query.data?.pages ?? []
  const cards = pages.flatMap((page) => (page?.state === 'found' ? page.cards : []))
  return {
    groupId,
    first: pages[0],
    cards,
    more: query.hasNextPage,
    isLoading: query.isLoading,
    isError: query.isError,
    isFetchingMore: query.isFetchingNextPage,
    fetchMore: () => void query.fetchNextPage(),
  }
}
