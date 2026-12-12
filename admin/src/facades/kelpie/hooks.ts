import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { KelpieAccountDevice, KelpieJobSummary } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { kelpieKeys } from './keys'

export const useKelpieDevices = (enabled = true) => {
  const api = useApiClient()
  const { me } = useAuthSession()
  return useQuery({
    queryKey: kelpieKeys.devices(me?.context.organizationId, me?.user.id, me?.context.teamId),
    queryFn: () => api.get<KelpieAccountDevice[]>('/api/v1/integrations/kelpie/devices'),
    enabled: enabled && Boolean(me), refetchInterval: 5_000, placeholderData: undefined,
  })
}
export const useKelpieJobs = (threadId?: string, enabled = true) => {
  const api = useApiClient()
  const { me } = useAuthSession()
  return useQuery({
    queryKey: kelpieKeys.jobs(me?.context.organizationId, me?.user.id, me?.context.teamId, threadId),
    queryFn: () => api.get<KelpieJobSummary[]>(`/api/v1/integrations/kelpie/jobs${threadId ? `?threadId=${threadId}` : ''}`),
    enabled: enabled && Boolean(me), refetchInterval: 5_000, placeholderData: undefined,
  })
}
export const useKelpieControl = () => {
  const api = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (action: { kind: 'revoke' | 'allow' | 'stop'; id: string }) => action.kind !== 'stop'
      ? api.post(`/api/v1/integrations/kelpie/devices/${action.id}/${action.kind}`, {})
      : api.delete(`/api/v1/integrations/kelpie/jobs/${action.id}`),
    onSuccess: () => { void cache.invalidateQueries({ queryKey: kelpieKeys.all }) },
  })
}
