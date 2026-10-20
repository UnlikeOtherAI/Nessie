import { useQuery } from '@tanstack/react-query'
import { SiteAgentEmbedConfigSchema } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { siteAgentKeys } from './keys'

export const useSiteAgentEmbedConfig = (publicId: string, enabled: boolean) => {
  const api = useApiClient()
  return useQuery({ queryKey: siteAgentKeys.embed(publicId), enabled, retry: false,
    queryFn: () => api.get(`/api/site-agent/embed/${encodeURIComponent(publicId)}/config`, SiteAgentEmbedConfigSchema) })
}
