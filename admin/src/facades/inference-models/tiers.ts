import { ApiClientError } from '@nessie/client-core'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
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

import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { inferenceModelKeys } from './keys'

/**
 * The organisation's models as people meet them: six tiers, Low to Ultra,
 * each a model and an effort the instance operator chose for the place a
 * team runs in. Three reads and four writes:
 *
 * - what one team's people may pick (`useModelTierOffers`), for every picker,
 *   with who may choose each level and why the team runs where it does;
 * - the installation's plan (`useModelTierPlan`), for Super users › AI models;
 * - an organisation's or a team's place, switch and level access
 *   (`useModelResidency`), for Admin › AI models.
 *
 * docs/standards/inference-model-availability.md.
 */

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

/**
 * The tiers a person picking a model sees (`GET /api/v1/inference/tiers`), for
 * the same team `GET /api/v1/agents/models` answers for: the agent's own team
 * when editing one, else the session's.
 */
export const useModelTierOffers = (agentId?: string, enabled = true) => {
  const apiClient = useApiClient()
  return useQuery<ModelTierOffers>({
    enabled,
    placeholderData: keepPreviousData,
    queryFn: () => apiClient.get(
      agentId ? `/api/v1/inference/tiers?agentId=${encodeURIComponent(agentId)}` : '/api/v1/inference/tiers',
      ModelTierOffersSchema,
    ),
    queryKey: inferenceModelKeys.tierOffers(agentId),
    staleTime: 60_000,
  })
}

const PLAN_PATH = '/api/v1/inference/tier-plan'

/**
 * The installation's plan (`GET /api/v1/inference/tier-plan`): each residency's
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

const residencyPath = (scope: ModelResidencyScope, teamId?: string): string => {
  const search = new URLSearchParams({ scope })
  if (scope === 'team' && teamId) search.set('teamId', teamId)
  return `/api/v1/inference/residency?${search.toString()}`
}

/**
 * Where a team's models run, the organisation's switch and who may choose
 * each level (`GET /api/v1/inference/residency`), in one read: at team scope it
 * carries the organisation's settings, the team's own and the counts the
 * confirm steps need. Owners and admins of the organisation or of the team
 * may read it; anybody else is refused, which resolves to `null` here — the
 * page then shows them what applies from the offers read instead.
 */
export const useModelResidency = (scope: ModelResidencyScope, teamId?: string, enabled = true) => {
  const apiClient = useApiClient()
  return useQuery<ModelResidencySettings | null>({
    enabled: enabled && (scope === 'organization' || Boolean(teamId)),
    // Each surface is remounted per scope, so a previous scope's answer never stands in.
    placeholderData: keepPreviousData,
    queryFn: async () => {
      try {
        return await apiClient.get(residencyPath(scope, teamId), ModelResidencySettingsSchema)
      } catch (error) {
        if (error instanceof ApiClientError && error.status === 403) return null
        throw error
      }
    },
    queryKey: inferenceModelKeys.residency(scope, teamId),
  })
}

/**
 * Every write here can move agents onto other models, so each one refreshes
 * every scope's residency and every picker's offer.
 */
const useResidencyWrite = <Body extends object>(path: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: Body) => apiClient.put<unknown>(path, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: inferenceModelKeys.tiers }),
  })
}

/**
 * Choose the organisation's place, or a team's own (`value: null`: follow the
 * organisation). Refused with `MODEL_RESIDENCY_UNAVAILABLE` or, while the
 * organisation requires its place, `SETTING_LOCKED_ABOVE` (409).
 */
export const useSaveModelResidency = () => useResidencyWrite<WriteModelResidencyBody>('/api/v1/inference/residency')

/** The organisation's "Require these settings for every team" switch: place and level access together. */
export const useSaveModelResidencyRequired = () =>
  useResidencyWrite<WriteModelResidencyRequiredBody>('/api/v1/inference/residency/required')

/**
 * Who may choose one level, for the organisation or a team (`access: null`
 * clears a team's own value). Refused with
 * `MODEL_LEVEL_ACCESS_LOOSER_THAN_ORGANISATION` or `MODEL_LEVEL_ACCESS_LAST_LEVEL`.
 */
export const useSaveModelLevelAccess = () => useResidencyWrite<WriteModelLevelAccessBody>('/api/v1/inference/level-access')
