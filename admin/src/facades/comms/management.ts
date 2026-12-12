import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { customerCommsKeys } from './keys'

export type CommsGrant = {
  userId: string
  displayName: string | null
  role: 'responder' | 'manager'
}

export type CommsGrants = {
  grants: CommsGrant[]
  monitorUserId: string | null
  canManage: boolean
}

const grantPath = (id: string) => `/api/v1/comms/endpoints/${encodeURIComponent(id)}/grants`

export const useCommsGrantCandidates = (id: string, enabled: boolean) => {
  const api = useApiClient()
  return useQuery({
    enabled,
    queryKey: customerCommsKeys.grantCandidates(id),
    queryFn: () => api.get<{ users: { id: string; displayName: string | null }[] }>(
      `/api/v1/comms/endpoints/${encodeURIComponent(id)}/grant-candidates`,
    ),
  })
}

export const useCommsGrants = (id: string | undefined, enabled = true) => {
  const api = useApiClient()
  return useQuery({
    enabled: Boolean(id) && enabled,
    queryKey: customerCommsKeys.grants(id ?? ''),
    queryFn: () => api.get<CommsGrants>(grantPath(id ?? '')),
  })
}

export const useCommsManagement = (id: string | undefined) => {
  const api = useApiClient()
  const queryClient = useQueryClient()
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: customerCommsKeys.endpoints() }),
      queryClient.invalidateQueries({ queryKey: customerCommsKeys.grants(id ?? '') }),
    ])
  }
  const endpointPath = `/api/v1/comms/endpoints/${encodeURIComponent(id ?? '')}`
  return {
    grant: useMutation({
      mutationFn: ({ userId, role }: { userId: string; role: CommsGrant['role'] }) =>
        api.put(`${grantPath(id ?? '')}/${encodeURIComponent(userId)}`, { role }),
      onSuccess: refresh,
    }),
    removeGrant: useMutation({
      mutationFn: (userId: string) => api.delete(
        `${grantPath(id ?? '')}/${encodeURIComponent(userId)}`,
        { remove: true },
      ),
      onSuccess: refresh,
    }),
    monitor: useMutation({
      mutationFn: (monitorUserId: string) => api.patch(`${endpointPath}/monitor`, { monitorUserId }),
      onSuccess: refresh,
    }),
    activate: useMutation({
      mutationFn: (input: { priorSenderStoppedAt: string; handoverReference: string }) =>
        api.post(`${endpointPath}/activate`, input),
      onSuccess: refresh,
    }),
  }
}

export const useEnrollCommsEndpoint = () => {
  const api = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (mailboxConnectionId: string) =>
      api.post<{ id: string }>('/api/v1/comms/endpoints', { mailboxConnectionId }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: customerCommsKeys.endpoints() })
    },
  })
}
