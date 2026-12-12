import type {
  EndStandingPolicyResponse,
  PrepareStandingPolicyBody,
  ExecutorStandingPolicyListResponse,
  PreparedStandingPolicyResponse,
  StandingPolicyMachineOptionsResponse,
  TriggerMachineAccessView,
} from '@nessie/schemas'
import { executorKeys } from '../executors/keys'
import { triggerKeys } from '../triggers/keys'
import { standingPolicyKeys } from './keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'

const LIVE_POLL_MS = 15_000

export const useTriggerMachineAccess = (triggerId?: string, enabled = true) =>
  useApiQuery<TriggerMachineAccessView>({
    enabled: enabled && Boolean(triggerId),
    keepPrevious: true,
    path: `/api/v1/workflows/triggers/${triggerId}/machine-access`,
    queryKey: standingPolicyKeys.trigger(triggerId),
    refetchInterval: (query) => (query.state.data?.state === 'live' ? LIVE_POLL_MS : false),
  })

export const useStandingPolicyMachines = (triggerId?: string, enabled = true) =>
  useApiQuery<StandingPolicyMachineOptionsResponse>({
    enabled: enabled && Boolean(triggerId),
    keepPrevious: true,
    path: `/api/v1/workflows/triggers/${triggerId}/machine-access/machines`,
    queryKey: standingPolicyKeys.machines(triggerId),
  })

export const usePrepareStandingPolicy = (triggerId?: string) =>
  useApiMutation<PreparedStandingPolicyResponse, PrepareStandingPolicyBody>({
    invalidate: [standingPolicyKeys.trigger(triggerId)],
    mutationFn: (api, body) => api.post(`/api/v1/workflows/triggers/${triggerId}/machine-access`, body),
  })

export const useExecutorStandingPolicies = (executorId?: string, enabled = true) =>
  useApiQuery<ExecutorStandingPolicyListResponse>({
    enabled: enabled && Boolean(executorId),
    keepPrevious: true,
    path: `/api/v1/workflows/executors/${executorId}/standing-policies`,
    queryKey: standingPolicyKeys.executor(executorId),
  })

export const useEndStandingPolicy = () =>
  useApiMutation<EndStandingPolicyResponse, { policyId: string; executorId?: string }>({
    invalidate: (_result, { executorId }) => [
      standingPolicyKeys.all,
      triggerKeys.all,
      ...(executorId ? [executorKeys.codingSessions(executorId)] : []),
    ],
    mutationFn: (api, { policyId }) => api.post(`/api/v1/workflows/standing-policies/${policyId}/end`, {}),
  })
