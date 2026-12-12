import { useApiMutation, useApiQuery } from '../shared/api-hooks'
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

export type SiteAgentInput = Pick<SiteAgentInstallation, 'name' | 'frontendOrigin' | 'instructions'> & {
  conversationEnabled?: boolean
}

const path = (id: string) => `/api/v1/comms/site-agents/${encodeURIComponent(id)}`
const quiet = () => undefined

export const useSiteAgentInstallations = (teamId: string | undefined, enabled: boolean) =>
  useApiQuery<SiteAgentInstallation[]>({
    enabled,
    path: '/api/v1/comms/site-agents',
    queryKey: keys.list(teamId ?? ''),
  })

export const useSiteAgentInstallation = (teamId: string | undefined, id: string | undefined, enabled: boolean) =>
  useApiQuery<SiteAgentInstallation>({
    enabled: enabled && Boolean(id),
    path: path(id ?? ''),
    queryKey: keys.detail(teamId ?? '', id ?? ''),
  })

export const useCreateSiteAgentInstallation = () =>
  useApiMutation<SiteAgentInstallation, SiteAgentInput & { id: string }>({
    waitForInvalidation: true,
    invalidateOnSettled: [keys.all],
    mutationFn: (api, input) => api.post<SiteAgentInstallation>('/api/v1/comms/site-agents', input),
    onError: quiet,
    onSuccess: (row, _input, { queryClient }) => queryClient.setQueryData(keys.detail(row.teamId, row.id), row),
  })

export const useUpdateSiteAgentInstallation = () =>
  useApiMutation<SiteAgentInstallation, { id: string; input: SiteAgentInput }>({
    waitForInvalidation: true,
    invalidateOnSettled: [keys.all],
    mutationFn: (api, { id, input }) => api.patch<SiteAgentInstallation>(path(id), input),
    onError: quiet,
    onSuccess: (row, _vars, { queryClient }) => queryClient.setQueryData(keys.detail(row.teamId, row.id), row),
  })

export const useDeleteSiteAgentInstallation = () =>
  useApiMutation<unknown, string>({
    waitForInvalidation: true,
    invalidateOnSettled: [keys.all],
    mutationFn: (api, id) => api.delete(path(id), { delete: true }),
    onError: quiet,
  })
