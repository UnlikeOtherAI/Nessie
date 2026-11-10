import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ModelResidencySettingsSchema,
  ModelTierOffersSchema,
  ModelTierPlanSettingsSchema,
  type ModelResidencySettings,
  type ModelTierOffers,
  type ModelTierPlanSettings,
  type WriteModelResidencyBody,
  type WriteModelTierPlanBody,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { inferenceModelKeys } from './keys'

/**
 * The organisation's models as people meet them: six tiers, Low to Ultra,
 * each a model and an effort the instance operator chose for the residency a
 * team works under. Three reads and two writes:
 *
 * - what one team's people may pick (`useModelTierOffers`), for every picker;
 * - the installation's plan (`useModelTierPlan`), for Super users › AI models;
 * - an organisation's or a team's residency (`useModelResidency`), for
 *   Admin › AI models.
 *
 * docs/standards/inference-model-availability.md.
 */

export {
  AGENT_MODEL_TIERS,
  DEFAULT_AGENT_MODEL_TIER,
  MODEL_RESIDENCIES,
  type AgentModelTier,
  type ModelResidency,
  type ModelResidencySettings,
  type ModelTierAssignment,
  type ModelTierOffer,
  type ModelTierOffers,
  type ModelTierPlan,
  type ModelTierPlanChoice,
  type ModelTierPlanSettings,
  type WriteModelResidencyBody,
  type WriteModelTierPlanBody,
} from '@nessie/schemas'

/**
 * The tiers a person picking a model sees (`GET /api/inference/tiers`), for
 * the same team `GET /api/agents/models` answers for: the agent's own team
 * when editing one, else the session's.
 */
export const useModelTierOffers = (agentId?: string, enabled = true) => {
  const apiClient = useApiClient()
  return useQuery<ModelTierOffers>({
    enabled,
    placeholderData: keepPreviousData,
    queryFn: () => apiClient.get(
      agentId ? `/api/inference/tiers?agentId=${encodeURIComponent(agentId)}` : '/api/inference/tiers',
      ModelTierOffersSchema,
    ),
    queryKey: inferenceModelKeys.tierOffers(agentId),
    staleTime: 60_000,
  })
}

const PLAN_PATH = '/api/inference/tier-plan'

/**
 * The installation's plan (`GET /api/inference/tier-plan`): each residency's
 * tiers, what people are offered on them at today's prices, and every live
 * model a tier may be given. Instance operator only, so `enabled` lets the
 * page ask only when the viewer is one.
 */
export const useModelTierPlan = (enabled = true) => {
  const apiClient = useApiClient()
  return useQuery<ModelTierPlanSettings>({
    enabled,
    queryFn: () => apiClient.get(PLAN_PATH, ModelTierPlanSettingsSchema),
    queryKey: inferenceModelKeys.tierPlan,
  })
}

/**
 * Save the whole plan. Refusals arrive as the API's own codes —
 * `MODEL_TIER_PLAN_DUPLICATE_TIER`, `MODEL_TIER_PLAN_HOST_OUTSIDE_RESIDENCY`,
 * `MODEL_TIER_PLAN_MODEL_UNAVAILABLE`, or the model service's own code with a
 * 503 when its catalogue cannot be read. A save invalidates everything under
 * the tiers prefix: every residency's offer reads from the plan.
 */
export const useSaveModelTierPlan = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: WriteModelTierPlanBody) =>
      apiClient.put<ModelTierPlanSettings>(PLAN_PATH, body, undefined, ModelTierPlanSettingsSchema),
    onSuccess: (settings) => {
      queryClient.setQueryData(inferenceModelKeys.tierPlan, settings)
      void queryClient.invalidateQueries({ queryKey: inferenceModelKeys.tiers })
    },
  })
}

const residencyPath = (scope: 'organization' | 'team', teamId?: string): string => {
  const search = new URLSearchParams({ scope })
  if (scope === 'team' && teamId) search.set('teamId', teamId)
  return `/api/inference/residency?${search.toString()}`
}

/**
 * Where one scope's models may run: its own choice, what applies once the
 * organisation's is taken into account, and the tiers each residency would
 * offer (`GET /api/inference/residency`). Owners and admins manage the
 * organisation and every team of it. A team scope waits for its id.
 */
export const useModelResidency = (scope: 'organization' | 'team', teamId?: string, enabled = true) => {
  const apiClient = useApiClient()
  return useQuery<ModelResidencySettings>({
    enabled: enabled && (scope === 'organization' || Boolean(teamId)),
    // Each surface is remounted per scope, so a previous scope's answer never stands in.
    placeholderData: keepPreviousData,
    queryFn: () => apiClient.get(residencyPath(scope, teamId), ModelResidencySettingsSchema),
    queryKey: inferenceModelKeys.residency(scope, teamId),
  })
}

/**
 * Choose a scope's residency, or clear it with `value: null` (a team then
 * follows its organisation). Refused with `MODEL_RESIDENCY_UNAVAILABLE`,
 * `MODEL_RESIDENCY_WIDER_THAN_ORGANISATION` or `SETTING_LOCKED_ABOVE` (409).
 * It invalidates every scope's residency and every offer: an organisation's
 * choice bounds each team's.
 */
export const useSaveModelResidency = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: WriteModelResidencyBody) =>
      apiClient.put<ModelResidencySettings>(
        '/api/inference/residency', body, undefined, ModelResidencySettingsSchema,
      ),
    onSuccess: (settings, body) => {
      queryClient.setQueryData(inferenceModelKeys.residency(body.scope, body.teamId), settings)
      void queryClient.invalidateQueries({ queryKey: inferenceModelKeys.tiers })
    },
  })
}
