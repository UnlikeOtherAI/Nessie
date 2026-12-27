import { z } from 'zod'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { appKeys } from './keys'

const CatalogTransportSchema = z.object({
  protocol: z.enum(['http', 'sse']),
  defaultTransportConfig: z.object({
    transport: z.enum(['http', 'sse']),
    url: z.string().url(),
  }),
})
type AppTransport = z.infer<typeof CatalogTransportSchema>['defaultTransportConfig']

/** Owner-only editor reads just the saved destination and transport. */
export const useCustomAppTransport = (appId: string, enabled: boolean) =>
  useApiQuery({
    enabled,
    gcTime: 0,
    queryFn: async (api) => {
      const entry = CatalogTransportSchema.parse(
        await api.get<unknown>(`/api/v1/integrations/mcp/catalog/${encodeURIComponent(appId)}`),
      )
      return { transport: entry.defaultTransportConfig.transport, url: entry.defaultTransportConfig.url }
    },
    queryKey: appKeys.transport(appId),
  })

export const useCorrectCustomAppTransport = () =>
  useApiMutation({
    mutationFn: async (api, { appId, transport }: { appId: string; transport: 'http' | 'sse' }) => {
      // The full catalogue reply includes connection details the editor doesn't need.
      await api.patch<unknown>(`/api/v1/integrations/mcp/catalog/${encodeURIComponent(appId)}/transport`, { transport })
    },
    onSuccess: (_result, { appId, transport }, { queryClient }) => {
      // A queued save can fail before the refresh finishes. Record the accepted
      // method immediately, but never reinstate a failed or retired read.
      const key = appKeys.transport(appId)
      if (queryClient.getQueryState(key)?.status === 'success') {
        queryClient.setQueryData<AppTransport>(key, current => current && { ...current, transport })
      }
      void queryClient.invalidateQueries({ queryKey: appKeys.all })
    },
  })
