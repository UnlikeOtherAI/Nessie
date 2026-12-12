import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useApiClient } from '../../providers/ApiClientProvider'
import { localInferenceKeys } from './keys'

export type LocalInferenceHost = {
  availability: 'online' | 'offline' | 'unknown'
  executorId: string | null
  id: string
  lastSeenAt: string | null
  models: Array<{ manifestDigest: string; name: string }>
  paused: boolean
  status: 'consented_pending_activation' | 'needs_rebinding' | 'pending' | 'revoked' | 'active' | 'unconfigured'
  transport: 'desktop' | 'executor'
  resource?: {
    resourceId: string
    capacity: number
    controlRevision: number
    paused: boolean
    healthReason: 'termination_uncertain' | null
  }
}

type HostList = { hosts: LocalInferenceHost[]; meta: { total: number } }

export const useLocalInferenceHosts = () => {
  const apiClient = useApiClient()
  return useQuery<HostList>({
    queryKey: localInferenceKeys.hosts,
    queryFn: async () => {
      const page = await apiClient.getPage<LocalInferenceHost[]>('/api/v1/inference/local/hosts')
      return {
        hosts: page.data,
        meta: { total: page.meta?.total ?? page.data.length },
      }
    },
    refetchInterval: 30_000,
  })
}

export const useLocalInferenceHostAction = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { action: 'pause' | 'resume' | 'revoke'; hostId: string }) =>
      apiClient.post(`/api/v1/inference/local/hosts/${input.hostId}/${input.action}`, {}),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: localInferenceKeys.all }),
  })
}

export const useLocalInferenceCapacity = () => {
  const api = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (input: { hostId: string; capacity: number }) =>
      api.post(`/api/v1/inference/local/hosts/${input.hostId}/capacity`, { capacity: input.capacity }),
    onSuccess: () => void cache.invalidateQueries({ queryKey: localInferenceKeys.all }),
  })
}

/** Registers a native-protected Desktop key. Model discovery still happens only
 * in the direct host daemon after the person has deliberately prepared it. */
export const useEnrollLocalInferenceDesktopHost = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { displayLabel: string; publicKey: string }) =>
      apiClient.post<{ hostId: string; organizationId: string }>('/api/v1/inference/local/hosts/enroll', input),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: localInferenceKeys.all }),
  })
}

export const usePrepareLocalInferenceBinding = () => {
  const apiClient = useApiClient()
  return useMutation({
    mutationFn: (input: { agentId: string; hostId: string; manifestDigest: string; modelName: string }) => {
      const { agentId, ...body } = input
      return apiClient.post<{ bindingId: string; challengeId: string; expiresAt: string }>(
        `/api/v1/inference/local/agents/${agentId}/prepare`, body,
      )
    },
  })
}

export const useConfirmLocalInferenceBinding = () => {
  const apiClient = useApiClient()
  return useMutation({
    mutationFn: (input: { agentId: string; challengeId: string; signature: string }) => {
      const { agentId, ...body } = input
      return apiClient.post<{ bindingId: string }>(`/api/v1/inference/local/agents/${agentId}/confirm`, body)
    },
  })
}

/** The Designer observes this server transition rather than treating an
 * executor command or a browser acknowledgement as local-machine consent. */
export const useLocalInferenceBindingStatus = (
  agentId: string | undefined,
  bindingId: string | undefined,
  enabled = true,
) => {
  const apiClient = useApiClient()
  return useQuery<{ bindingId: string; status: LocalInferenceHost['status'] }>({
    enabled: enabled && Boolean(agentId) && Boolean(bindingId),
    // A consent status is authority for one exact agent/binding pair. Keep it
    // during that pair's refetch only; never replay it onto another approval.
    placeholderData: (previousData, previousQuery) => (
      previousQuery?.queryKey[2] === agentId && previousQuery?.queryKey[3] === bindingId
        ? previousData
        : undefined
    ),
    queryKey: localInferenceKeys.bindingStatus(agentId, bindingId),
    queryFn: () => apiClient.get(
      `/api/v1/inference/local/agents/${agentId ?? ''}/bindings/${bindingId ?? ''}/status`,
    ),
    refetchInterval: 2_000,
  })
}

export const useCheckLocalInferenceBindingStatus = () => {
  const apiClient = useApiClient()
  return useMutation({
    mutationFn: (input: { agentId: string; bindingId: string }) => apiClient.get<{
      bindingId: string
      status: LocalInferenceHost['status']
    }>(`/api/v1/inference/local/agents/${input.agentId}/bindings/${input.bindingId}/status`),
  })
}
