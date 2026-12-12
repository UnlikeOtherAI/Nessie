import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { AgentSpecialistGraph, OutcomeJobRecord } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { outcomeJobKeys } from './keys'

export const useOutcomeJob = (jobId: string | null) => {
  const api = useApiClient()
  return useQuery({
    enabled: Boolean(jobId),
    queryKey: outcomeJobKeys.detail(jobId ?? ''),
    queryFn: () => api.get<OutcomeJobRecord>(`/api/v1/agents/outcome-jobs/${jobId}`),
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
    queryFn: () => api.get<OutcomeJobRecord[]>(`/api/v1/agents/outcome-jobs?rootRunId=${encodeURIComponent(rootRunId)}`),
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
    queryFn: () => api.get<AgentSpecialistGraph>(`/api/v1/agents/outcome-jobs/${jobId}/graph`),
    // Another job's specialist names and assignment controls must not replay here.
    placeholderData: undefined,
    refetchInterval: jobId ? 5_000 : false,
  })
}

const useOutcomeJobAction = (action: 'finish' | 'save-team' | 'stop') => {
  const api = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (jobId: string) => api.post<OutcomeJobRecord>(`/api/v1/agents/outcome-jobs/${jobId}/${action}`),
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
      api.post(`/api/v1/agents/outcome-jobs/${jobId}/access/${blockId}/resume`),
    onSuccess: (_response, { jobId }) => cache.invalidateQueries({ queryKey: outcomeJobKeys.detail(jobId) }),
  })
}
