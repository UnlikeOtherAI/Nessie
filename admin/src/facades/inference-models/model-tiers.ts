import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import {
  EffectiveModelTiersSchema,
  InstallationModelTiersSettingsSchema,
  ModelTiersSettingsSchema,
  type EffectiveModelTiers,
  type InstallationModelTiersSettings,
  type ModelTiersSettings,
  type WriteInstallationModelTiersBody,
  type WriteModelTiersSettingsBody,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { inferenceModelKeys } from './keys'

/**
 * Simple model choices: up to five plain-language levels an organisation or a
 * team maps onto Ledger models, offered by the agent model picker in place of
 * provider model names.
 *
 * Presentation, not authorization — availability on `/admin/models` stays the
 * only authorization, so the effective levels are not filtered by it: the
 * picker intersects them with its own already filtered options.
 * docs/plans/2026-09-28-simple-model-choices.md.
 */

export {
  MODEL_TIER_CREDITS_PER_USD_MAX,
  MODEL_TIER_CREDITS_PER_USD_MIN,
  MODEL_TIER_LEVELS,
  MODEL_TIER_REFERENCE_CREDITS_DEFAULT,
  MODEL_TIER_REFERENCE_CREDITS_MAX,
  MODEL_TIER_REFERENCE_CREDITS_MIN,
  type EffectiveModelTier,
  type EffectiveModelTiers,
  type InstallationModelTiersSettings,
  type InstallationModelTiersValue,
  type ModelTier,
  type ModelTierChoice,
  type ModelTierEstimate,
  type ModelTierLevel,
  type ModelTierScope,
  type ModelTierSourceScope,
  type ModelTiersSettings,
  type ModelTiersValue,
  type WriteInstallationModelTiersBody,
  type WriteModelTiersSettingsBody,
} from '@nessie/schemas'

/**
 * The levels a person picking a model sees (`GET /api/inference/model-tiers`),
 * for the same team `GET /api/agents/models` answers for: the agent's own team
 * when editing one, else the session's. Switched off is `{ enabled: false,
 * tiers: [] }`.
 */
export const useEffectiveModelTiers = (agentId?: string, enabled = true) => {
  const apiClient = useApiClient()
  return useQuery<EffectiveModelTiers>({
    enabled,
    placeholderData: keepPreviousData,
    queryFn: () => apiClient.get(
      agentId
        ? `/api/inference/model-tiers?agentId=${encodeURIComponent(agentId)}`
        : '/api/inference/model-tiers',
      EffectiveModelTiersSchema,
    ),
    queryKey: inferenceModelKeys.effectiveModelTiers(agentId),
    staleTime: 60_000,
  })
}

const settingsPath = (scope: 'organization' | 'team', teamId?: string): string => {
  const search = new URLSearchParams({ scope })
  if (scope === 'team' && teamId) search.set('teamId', teamId)
  return `/api/inference/model-tiers/settings?${search.toString()}`
}

/**
 * One scope's own ladder, what is in force there and where it came from, and
 * the live models a level may map to (`choices` is null, with
 * `catalogueError`, when Ledger cannot be read). Owners and admins manage the
 * organisation and every team equally. A team scope waits for its id,
 * and `enabled` lets a surface ask only when the viewer may open it.
 */
export const useModelTierSettings = (
  scope: 'organization' | 'team',
  teamId?: string,
  enabled = true,
) => {
  const apiClient = useApiClient()
  return useQuery<ModelTiersSettings>({
    enabled: enabled && (scope === 'organization' || Boolean(teamId)),
    // Organisation configuration, not private data; and each surface is
    // remounted per scope, so a previous scope's ladder never stands in.
    placeholderData: keepPreviousData,
    queryFn: () => apiClient.get(settingsPath(scope, teamId), ModelTiersSettingsSchema),
    queryKey: inferenceModelKeys.modelTierSettings(scope, teamId),
  })
}

/**
 * Save one scope's ladder, or clear it with `value: null` (a team then uses
 * the organisation's). Refusals arrive as the API's own codes —
 * `MODEL_TIERS_DUPLICATE_LEVEL`, `MODEL_TIERS_DUPLICATE_MODEL`,
 * `MODEL_TIERS_EMPTY`, `MODEL_TIER_MODEL_UNAVAILABLE`, `SETTING_LOCKED_ABOVE`
 * (409), or Ledger's own code with a 503 when the catalogue cannot be read.
 *
 * A save invalidates every scope's settings and every effective read: an
 * organisation write changes what each team inherits and what each picker
 * offers, not only the scope that was edited.
 */
export const useSaveModelTierSettings = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (body: WriteModelTiersSettingsBody) =>
      apiClient.put<ModelTiersSettings>(
        '/api/inference/model-tiers/settings',
        body,
        undefined,
        ModelTiersSettingsSchema,
      ),
    onSuccess: (settings, body) => {
      queryClient.setQueryData(
        inferenceModelKeys.modelTierSettings(body.scope, body.teamId),
        settings,
      )
      void queryClient.invalidateQueries({ queryKey: inferenceModelKeys.modelTiers })
    },
  })
}

const INSTALLATION_PATH = '/api/inference/model-tiers/installation'

/**
 * The installation's setup (`GET /api/inference/model-tiers/installation`):
 * the default levels every organisation starts from, what an estimate is
 * stated in, and — as `preview` — what people are being shown at today's
 * prices. Instance operator only, so `enabled` lets the page ask only when
 * the viewer is one.
 */
export const useInstallationModelTiers = (enabled = true) => {
  const apiClient = useApiClient()
  return useQuery<InstallationModelTiersSettings>({
    enabled,
    queryFn: () => apiClient.get(INSTALLATION_PATH, InstallationModelTiersSettingsSchema),
    queryKey: inferenceModelKeys.installationModelTiers,
  })
}

/**
 * Save the installation's defaults, or remove them with `value: null`. It
 * invalidates everything under the levels' prefix: every organisation that
 * has no ladder of its own, and every estimate, reads from this value.
 */
export const useSaveInstallationModelTiers = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (body: WriteInstallationModelTiersBody) =>
      apiClient.put<InstallationModelTiersSettings>(
        INSTALLATION_PATH,
        body,
        undefined,
        InstallationModelTiersSettingsSchema,
      ),
    onSuccess: (settings) => {
      queryClient.setQueryData(inferenceModelKeys.installationModelTiers, settings)
      void queryClient.invalidateQueries({ queryKey: inferenceModelKeys.modelTiers })
    },
  })
}
