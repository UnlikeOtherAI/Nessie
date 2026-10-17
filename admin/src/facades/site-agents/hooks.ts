import { useQuery, useQueryClient } from '@tanstack/react-query'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'

export type SiteAgentInstallation = {
  id: string
  agentId: string
  publicId: string
  name: string
  frontendOrigin: string
  instructions: string
  state: 'draft' | 'deleting' | 'deleted'
  createdAt: string
}

export type SiteAgentInput = Pick<SiteAgentInstallation, 'name' | 'frontendOrigin' | 'instructions'>

const keys = {
  all: ['site-agent-installations'] as const,
  list: () => [...keys.all, 'list'] as const,
  detail: (id: string) => [...keys.all, id] as const,
}
const path = (id: string) => `/api/site-agents/${encodeURIComponent(id)}`
const quiet = () => undefined

export const useSiteAgentInstallations = (enabled: boolean) => {
  const api = useApiClient()
  return useQuery<SiteAgentInstallation[]>({
    enabled,
    queryKey: keys.list(),
    queryFn: () => api.get('/api/site-agents'),
  })
}

export const useSiteAgentInstallation = (id: string | undefined, enabled: boolean) => {
  const api = useApiClient()
  return useQuery<SiteAgentInstallation>({
    enabled: enabled && Boolean(id),
    queryKey: keys.detail(id ?? ''),
    queryFn: () => api.get(path(id ?? '')),
  })
}

export const useCreateSiteAgentInstallation = () => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: SiteAgentInput & { id: string }) => api.post('/api/site-agents', input)
      as Promise<SiteAgentInstallation>,
    onError: quiet,
    onSuccess: (row) => client.setQueryData(keys.detail(row.id), row),
    onSettled: () => client.invalidateQueries({ queryKey: keys.all }),
  })
}

export const useUpdateSiteAgentInstallation = () => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: SiteAgentInput }) => api.patch(path(id), input)
      as Promise<SiteAgentInstallation>,
    onError: quiet,
    onSuccess: (row) => client.setQueryData(keys.detail(row.id), row),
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
