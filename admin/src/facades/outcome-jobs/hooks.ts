import type { AgentSpecialistGraph, CustomerOutcomeJobRecord } from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { outcomeJobKeys } from './keys'

export const useOutcomeJob = (jobId: string | null) =>
  useApiQuery<CustomerOutcomeJobRecord>({
    enabled: Boolean(jobId),
    path: `/api/v1/agents/outcome-jobs/${jobId}`,
    placeholderData: undefined,
    queryKey: outcomeJobKeys.detail(jobId ?? ''),
  })

export const useOutcomeJobForRun = (rootRunId: string) =>
  useApiQuery<CustomerOutcomeJobRecord[]>({
    enabled: Boolean(rootRunId),
    path: withQueryParams('/api/v1/agents/outcome-jobs', { rootRunId }),
    placeholderData: undefined,
    queryKey: outcomeJobKeys.rootRun(rootRunId),
  })

export const useOutcomeJobGraph = (jobId: string | null) =>
  useApiQuery<AgentSpecialistGraph>({
    enabled: Boolean(jobId),
    path: `/api/v1/agents/outcome-jobs/${jobId}/graph`,
    placeholderData: undefined,
    queryKey: outcomeJobKeys.graph(jobId ?? ''),
  })

const useOutcomeJobAction = (action: 'finish' | 'save-team' | 'stop') =>
  useApiMutation<CustomerOutcomeJobRecord, string>({
    waitForInvalidation: true,
    invalidate: (_response, jobId) => [outcomeJobKeys.detail(jobId)],
    mutationFn: (api, jobId) => api.post<CustomerOutcomeJobRecord>(`/api/v1/agents/outcome-jobs/${jobId}/${action}`),
  })

export const useFinishOutcomeJob = () => useOutcomeJobAction('finish')
export const useSaveOutcomeTeam = () => useOutcomeJobAction('save-team')
export const useStopOutcomeJob = () => useOutcomeJobAction('stop')

export const useResumeOutcomeJobAccess = () =>
  useApiMutation<unknown, { jobId: string; blockId: string }>({
    waitForInvalidation: true,
    invalidate: (_response, { jobId }) => [outcomeJobKeys.detail(jobId)],
    mutationFn: (api, { jobId, blockId }) => api.post(`/api/v1/agents/outcome-jobs/${jobId}/access/${blockId}/resume`),
  })
