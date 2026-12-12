import { ApiClientError } from '@nessie/client-core'
import {
  ModelResidencySettingsSchema,
  ModelTierOffersSchema,
  ModelTierPlanSettingsSchema,
  type ModelResidencyScope,
  type ModelResidencySettings,
  type ModelTierOffers,
  type ModelTierPlanSettings,
  type WriteModelLevelAccessBody,
  type WriteModelResidencyBody,
  type WriteModelResidencyRequiredBody,
  type WriteModelTierPlanBody,
} from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { inferenceModelKeys } from './keys'

export {
  AGENT_MODEL_TIERS,
  DEFAULT_AGENT_MODEL_TIER,
  MODEL_RESIDENCIES,
  type AgentModelTier,
  type ModelLevelAccess,
  type ModelResidency,
  type ModelResidencySettings,
  type ModelResidencySource,
  type ModelTierAssignment,
  type ModelTierCallerOffer,
  type ModelTierOffer,
  type ModelTierOffers,
  type ModelTierPlan,
  type ModelTierPlanChoice,
  type ModelTierPlanSettings,
  type WriteModelResidencyBody,
  type WriteModelTierPlanBody,
} from '@nessie/schemas'

const PLAN_PATH = '/api/v1/inference/tier-plan'

export const useModelTierOffers = (agentId?: string, enabled = true) =>
  useApiQuery<ModelTierOffers>({
    enabled,
    keepPrevious: true,
    path: withQueryParams('/api/v1/inference/tiers', { agentId }),
    queryKey: inferenceModelKeys.tierOffers(agentId),
    schema: ModelTierOffersSchema,
    staleTime: 60_000,
  })

export const useModelTierPlan = (enabled = true) =>
  useApiQuery<ModelTierPlanSettings>({
    enabled,
    path: PLAN_PATH,
    queryKey: inferenceModelKeys.tierPlan,
    schema: ModelTierPlanSettingsSchema,
  })

export const useSaveModelTierPlan = () =>
  useApiMutation<ModelTierPlanSettings, WriteModelTierPlanBody>({
    mutationFn: (apiClient, body) =>
      apiClient.put<ModelTierPlanSettings>(PLAN_PATH, body, undefined, ModelTierPlanSettingsSchema),
    onSuccess: (settings, _body, { queryClient }) => {
      queryClient.setQueryData(inferenceModelKeys.tierPlan, settings)
      void queryClient.invalidateQueries({ queryKey: inferenceModelKeys.tiers })
    },
  })

export const useModelResidency = (scope: ModelResidencyScope, teamId?: string, enabled = true) =>
  useApiQuery<ModelResidencySettings | null>({
    enabled: enabled && (scope === 'organization' || Boolean(teamId)),
    keepPrevious: true,
    queryFn: async (apiClient) => {
      try {
        return await apiClient.get(
          withQueryParams('/api/v1/inference/residency', { scope, teamId: scope === 'team' ? teamId : undefined }),
          ModelResidencySettingsSchema,
        )
      } catch (error) {
        if (error instanceof ApiClientError && error.status === 403) return null
        throw error
      }
    },
    queryKey: inferenceModelKeys.residency(scope, teamId),
  })

const useResidencyWrite = <Body extends object>(path: string) =>
  useApiMutation<unknown, Body>({
    waitForInvalidation: true,
    invalidate: [inferenceModelKeys.tiers],
    mutationFn: (apiClient, body) => apiClient.put<unknown>(path, body),
  })

export const useSaveModelResidency = () => useResidencyWrite<WriteModelResidencyBody>('/api/v1/inference/residency')
export const useSaveModelResidencyRequired = () =>
  useResidencyWrite<WriteModelResidencyRequiredBody>('/api/v1/inference/residency/required')
export const useSaveModelLevelAccess = () => useResidencyWrite<WriteModelLevelAccessBody>('/api/v1/inference/level-access')
