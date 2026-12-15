import type { WebSearchRequest, WebSearchResponsePayload } from '@nessie/schemas'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { webSearchKeys } from './keys'
import { fetchWebSearchPage } from './request'

export const useWebSearchPage = (input: WebSearchRequest | null) =>
  useApiQuery<WebSearchResponsePayload>({
    enabled: input !== null,
    keepPrevious: true,
    queryFn: (apiClient) => fetchWebSearchPage(apiClient, input!),
    queryKey: webSearchKeys.page(input?.query ?? '', input?.page ?? 0, input?.count ?? 0, input?.source),
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    retry: false,
    staleTime: 'static',
  })

export const useRefreshWebSearchPage = () =>
  useApiMutation<WebSearchResponsePayload, WebSearchRequest>({
    mutationFn: (client, request) => fetchWebSearchPage(client, request),
    onSuccess: (page, request, { queryClient }) => {
      queryClient.setQueryData(webSearchKeys.page(page.query, page.page, page.count, request.source), page)
    },
    retry: false,
  })
