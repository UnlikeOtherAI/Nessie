import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import type { AgentSpecialistGraph, CustomerOutcomeJobRecord } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { outcomeJobKeys } from './keys'

export const useOutcomeJob = (jobId: string | null) => {
  const api = useApiClient()
  return useQuery({
    enabled: Boolean(jobId),
    queryKey: outcomeJobKeys.detail(jobId ?? ''),
    queryFn: () => api.get<CustomerOutcomeJobRecord>(`/api/outcome-jobs/${jobId}`),
    // A prior job can carry private artifacts and actions from another origin thread.
    placeholderData: undefined,
    refetchInterval: jobId ? 5_000 : false,
  })
}

export const useOutcomeJobForRun = (rootRunId: string) => {
  const api = useApiClient()
  return useQuery({
    enabled: Boolean(rootRunId),
    queryKey: outcomeJobKeys.rootRun(rootRunId),
    queryFn: () => api.get<CustomerOutcomeJobRecord[]>(`/api/outcome-jobs?rootRunId=${encodeURIComponent(rootRunId)}`),
    // A run can resolve to a different requester-scoped job and disclosure basis.
    placeholderData: undefined,
    refetchInterval: rootRunId ? 5_000 : false,
  })
}

export const useOutcomeJobGraph = (jobId: string | null) => {
  const api = useApiClient()
  return useQuery({
    enabled: Boolean(jobId),
    queryKey: outcomeJobKeys.graph(jobId ?? ''),
    queryFn: () => api.get<AgentSpecialistGraph>(`/api/outcome-jobs/${jobId}/graph`),
    // Another job's specialist names and assignment controls must not replay here.
    placeholderData: undefined,
    refetchInterval: jobId ? 5_000 : false,
  })
}

const useOutcomeJobAction = (action: 'finish' | 'save-team' | 'stop') => {
  const api = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (jobId: string) => api.post<CustomerOutcomeJobRecord>(`/api/outcome-jobs/${jobId}/${action}`),
    onSuccess: (_response, jobId) => cache.invalidateQueries({ queryKey: outcomeJobKeys.detail(jobId) }),
  })
}

export const useFinishOutcomeJob = () => useOutcomeJobAction('finish')
export const useSaveOutcomeTeam = () => useOutcomeJobAction('save-team')
export const useStopOutcomeJob = () => useOutcomeJobAction('stop')

export const useResumeOutcomeJobAccess = () => {
  const api = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: ({ jobId, blockId }: { jobId: string; blockId: string }) =>
      api.post(`/api/outcome-jobs/${jobId}/access/${blockId}/resume`),
    onSuccess: (_response, { jobId }) => cache.invalidateQueries({ queryKey: outcomeJobKeys.detail(jobId) }),
  })
}
