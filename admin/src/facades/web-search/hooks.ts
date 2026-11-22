import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { WebSearchRequest, WebSearchResponsePayload } from '@nessie/schemas'

import { webSearchKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'

/**
 * A page of web results, fetched because a person asked for it.
 *
 * The card a run posted already carries the page the agent fetched, so this
 * only runs when the reader has paged away from it — a thread full of search
 * cards costs nothing to open, and every search here is one somebody clicked
 * for. Pages stay cached under their own key so paging back is free.
 */
export const useWebSearchPage = (
  input: WebSearchRequest | null,
) => {
  const apiClient = useApiClient()

  return useQuery<WebSearchResponsePayload>({
    enabled: input !== null,
    placeholderData: keepPreviousData,
    queryFn: () => apiClient.post<WebSearchResponsePayload>('/api/web-search', input!),
    queryKey: webSearchKeys.page(input?.query ?? '', input?.page ?? 0, input?.count ?? 0, input?.source),
    // A page of search results does not change while somebody reads it, and
    // refetching one spends a provider credit.
    staleTime: 10 * 60 * 1000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  })
}
