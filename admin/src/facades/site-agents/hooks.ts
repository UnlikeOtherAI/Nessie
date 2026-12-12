import { useQuery, useQueryClient } from '@tanstack/react-query'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { siteAgentKeys as keys } from './keys'

export type SiteAgentInstallation = {
  id: string
  teamId: string
  agentId: string
  publicId: string
  name: string
  frontendOrigin: string
  instructions: string
  conversationEnabled: boolean
  state: 'draft' | 'deleting' | 'deleted'
  createdAt: string
  scriptUrl?: string
}

export type SiteAgentInput = Pick<SiteAgentInstallation, 'name' | 'frontendOrigin' | 'instructions'> & { conversationEnabled?: boolean }

const path = (id: string) => `/api/v1/comms/site-agents/${encodeURIComponent(id)}`
const quiet = () => undefined

export const useSiteAgentInstallations = (teamId: string | undefined, enabled: boolean) => {
  const api = useApiClient()
  return useQuery<SiteAgentInstallation[]>({
    enabled,
    queryKey: keys.list(teamId ?? ''),
    queryFn: () => api.get<SiteAgentInstallation[]>('/api/v1/comms/site-agents'),
  })
}

export const useSiteAgentInstallation = (
  teamId: string | undefined, id: string | undefined, enabled: boolean,
) => {
  const api = useApiClient()
  return useQuery<SiteAgentInstallation>({
    enabled: enabled && Boolean(id),
    queryKey: keys.detail(teamId ?? '', id ?? ''),
    queryFn: () => api.get<SiteAgentInstallation>(path(id ?? '')),
  })
}

export const useCreateSiteAgentInstallation = () => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: SiteAgentInput & { id: string }) =>
      api.post<SiteAgentInstallation>('/api/v1/comms/site-agents', input),
    onError: quiet,
    onSuccess: (row) => client.setQueryData(keys.detail(row.teamId, row.id), row),
    onSettled: () => client.invalidateQueries({ queryKey: keys.all }),
  })
}

export const useUpdateSiteAgentInstallation = () => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: SiteAgentInput }) =>
      api.patch<SiteAgentInstallation>(path(id), input),
    onError: quiet,
    onSuccess: (row) => client.setQueryData(keys.detail(row.teamId, row.id), row),
    onSettled: () => client.invalidateQueries({ queryKey: keys.all }),
  })
}

export const useDeleteSiteAgentInstallation = () => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.delete(path(id), { delete: true }),
    onError: quiet,
    onSettled: () => client.invalidateQueries({ queryKey: keys.all }),
  })
}
