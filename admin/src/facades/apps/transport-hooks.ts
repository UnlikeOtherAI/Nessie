import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import { z } from 'zod'

import { useApiClient } from '../../providers/ApiClientProvider'
import { APPS_QUERY_KEY } from './hooks'
import { appKeys } from './keys'

const CatalogTransportSchema = z.object({
  protocol: z.enum(['http', 'sse']),
  defaultTransportConfig: z.object({
    transport: z.enum(['http', 'sse']),
    url: z.string().url(),
  }),
})

/** Owner-only editor reads just the saved destination and transport. */
export const useCustomAppTransport = (appId: string, enabled: boolean) => {
  const apiClient = useApiClient()
  return useQuery({
    enabled,
    // The editor saves against the app it is on but shows the address and
    // method this read returned, so another app's must never stand in.
    placeholderData: undefined,
    queryKey: appKeys.transport(appId),
    queryFn: async () => {
      const entry = CatalogTransportSchema.parse(await apiClient.get<unknown>(
        `/api/v1/integrations/mcp/catalog/${encodeURIComponent(appId)}`,
      ))
      return {
        transport: entry.defaultTransportConfig.transport,
        url: entry.defaultTransportConfig.url,
      }
    },
  })
}

export const useCorrectCustomAppTransport = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ appId, transport }: { appId: string; transport: 'http' | 'sse' }) =>
      apiClient.patch<unknown>(`/api/v1/integrations/mcp/catalog/${encodeURIComponent(appId)}/transport`, { transport }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: APPS_QUERY_KEY })
    },
  })
}
