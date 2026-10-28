import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { siteAgentKeys } from './keys'

export type SiteAgentHostIdentity = { enabled: boolean; revision?: number;
  health?: 'ready' | 'disabled' | 'reauthorization_required' | 'unavailable';
  publicKey: Record<string, string>; externalTenantRef: string }
const path = (id: string) => `/api/site-agents/${encodeURIComponent(id)}/host-identity`
export const useSiteAgentHostIdentity = (id: string) => {
  const api = useApiClient()
  return useQuery({ queryKey: [...siteAgentKeys.all, 'host-identity', id],
    queryFn: () => api.get<SiteAgentHostIdentity | null>(path(id)) })
}
export const useConfigureSiteAgentHostIdentity = (id: string) => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({ mutationFn: (input: SiteAgentHostIdentity) => api.post(path(id), input),
    onSuccess: () => client.invalidateQueries({ queryKey: siteAgentKeys.all }) })
}
