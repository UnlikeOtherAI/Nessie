import { useQuery } from '@tanstack/react-query'
import { SiteAgentEmbedConfigSchema } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { siteAgentKeys } from './keys'

export const useSiteAgentEmbedConfig = (publicId: string, enabled: boolean, hostOrigin?: string | null) => {
  const api = useApiClient()
  return useQuery({ queryKey: [...siteAgentKeys.embed(publicId), hostOrigin ?? null], enabled, retry: false,
    queryFn: () => api.get(`/api/site-agent/embed/${encodeURIComponent(publicId)}/config`
      + (hostOrigin ? `?origin=${encodeURIComponent(hostOrigin)}` : ''), SiteAgentEmbedConfigSchema) })
}

export const issueSiteAgentSessionHandoff = async (api: Pick<import('@nessie/client-core').ApiClient, 'post'>,
  target: { installationId: string; hostOrigin: string }, slot: string | null): Promise<string> => {
  const result = await api.post<{ token: string }>('/api/auth/debug-login/issue', { siteAgent: target },
    slot ? { 'x-nessie-account-slot': slot } : undefined)
  return result.token
}
