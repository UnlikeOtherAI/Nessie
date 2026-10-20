import { useQuery } from '@tanstack/react-query'
import { SiteAgentEmbedConfigSchema } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'

export const useSiteAgentEmbedConfig = (publicId: string, enabled: boolean) => {
  const api = useApiClient()
  return useQuery({ queryKey: ['site-agent-embed', publicId], enabled, retry: false,
    queryFn: () => api.get(`/api/site-agent/embed/${encodeURIComponent(publicId)}/config`, SiteAgentEmbedConfigSchema) })
}
