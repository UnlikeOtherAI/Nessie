import type {
  EndStandingPolicyResponse,
  ExecutorStandingPolicyListResponse,
} from '@nessie/schemas'
import { executorKeys } from '../executors/keys'
import { triggerKeys } from '../triggers/keys'
import { standingPolicyKeys } from './keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'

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
