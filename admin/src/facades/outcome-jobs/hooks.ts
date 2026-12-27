import type { AgentSpecialistGraph, CustomerOutcomeJobRecord } from '@nessie/schemas'
import { useMutationState } from '@tanstack/react-query'
import { claimError } from '../../lib/claimed-errors'
import { withQueryParams } from '../../lib/url'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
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

type JobAction = { kind: 'finish' | 'save-team' | 'stop' } | { kind: 'resume'; blockId: string }

/** A job can be open both in its conversation and under Sub-agents. */
export function useOutcomeJobAction(jobId: string) {
  const { generation } = useTeamContentContext()
  const scope = { id: `outcome-job:${generation}:${jobId}` }
  const latest = useMutationState({
    filters: { predicate: mutation => mutation.options.scope?.id === scope.id },
    select: mutation => ({ status: mutation.state.status, error: mutation.state.error }),
  }).at(-1)
  const busy = latest?.status === 'pending'
  const action = useApiMutation<CustomerOutcomeJobRecord, { jobId: string; input: JobAction }>({
    scope,
    waitForInvalidation: true,
    invalidate: (job, { jobId: id }) => [
      outcomeJobKeys.detail(id), outcomeJobKeys.graph(id),
      ...(job.rootRunId ? [outcomeJobKeys.rootRun(job.rootRunId)] : []),
    ],
    mutationFn: (api, { jobId: id, input }) => {
      const path = input.kind === 'resume' ? `access/${input.blockId}/resume` : input.kind
      return api.post<CustomerOutcomeJobRecord>(`/api/v1/agents/outcome-jobs/${id}/${path}`)
    },
  })
  const current = action.variables?.jobId === jobId ? action.variables.input : undefined
  return {
    busy,
    pending: action.isPending ? current : undefined,
    // Only the initiating card reports the failure. A retry from either view clears it.
    failure: action.isError && current && latest?.error === action.error
      ? { kind: current.kind, error: action.error } : null,
    submit: (input: JobAction) => {
      if (!busy) action.mutate({ jobId, input }, { onError: claimError })
    },
  }
}
