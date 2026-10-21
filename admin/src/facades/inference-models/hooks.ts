import { useQueryClient } from '@tanstack/react-query'
import type { ModelHostingRegion } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'

import { agentKeys } from '../agents/keys'
import { inferenceModelKeys } from './keys'
import { usePagedList } from '../pagination/usePagedList'
import { useApiClient } from '../../providers/ApiClientProvider'

/**
 * The deployment's model catalogue as an organisation owner governs it.
 *
 * The list is **Ledger's**, read live per request, with this organisation's own
 * enable/disable decisions folded in — so a row may have no local database
 * identity at all, and a Ledger that cannot be read is an error state rather
 * than a stale list. Personal model subscriptions are deliberately absent: an
 * organisation owner has no standing over somebody's own consumer plan
 * (docs/standards/personal-model-subscriptions.md).
 */

export type DeploymentModelRecord = {
  /** Agents in this organisation currently pinned to this exact pair. */
  agentCount: number
  /** Off because of the scope's hosting regions, whatever the pair's own switch says. */
  blockedByRegion: boolean
  description?: string
  displayName: string
  enabled: boolean
  /** False means "no local decision yet" — the Ledger default applies. */
  hasLocalDecision: boolean
  /** Where the pair's host stands, or null for a service Nessie does not know. */
  hostingRegion: ModelHostingRegion | null
  model: string
  provider: string
  providerDisplayName: string
}

export type InferenceModelTestResult = {
  failure?: { code: string; message: string }
  latencyMs: number
  model: string
  ok: boolean
  provider: string
  reply?: string
}

export type DeploymentModelCatalogFilters = {
  /** Case-insensitive partial Ledger provider key or display name. */
  provider?: string
  /** Case-insensitive partial Ledger model identifier. */
  model?: string
}

export type SetDeploymentModelsEnabledResult = {
  enabled: boolean
  updatedCount: number
}

/**
 * One page of the organisation's catalogue, or of a team's narrowing of it.
 *
 * No pagination `scope` is passed for a team: the AI models page names its
 * scope in `?scope=team:<id>` and clears the cursor whenever that changes, so
 * a cursor can never be read against another team's list — and a pagination
 * scope, written unprefixed, would land on that same `?scope=` and overwrite
 * the page's own.
 */
export const useDeploymentModelCatalog = (
  enabled: boolean,
  filters: DeploymentModelCatalogFilters = {},
  teamId?: string,
) =>
  usePagedList<DeploymentModelRecord>({ preferenceKey: 'models',
    enabled,
    path: teamId
      ? `/api/teams/${encodeURIComponent(teamId)}/inference/model-catalog`
      : '/api/inference/model-catalog',
    params: filters,
    queryKey: teamId
      ? inferenceModelKeys.teamCatalog(teamId)
      : inferenceModelKeys.catalog,
  })

export const useSetDeploymentModelEnabled = (teamId?: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: { enabled: boolean; model: string; provider: string }) =>
      apiClient.patch<DeploymentModelRecord>(
        teamId
          ? `/api/teams/${encodeURIComponent(teamId)}/inference/model-catalog`
          : '/api/inference/model-catalog',
        input,
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: inferenceModelKeys.all })
      // The Agent Designer's picker is the same decision seen from the other
      // side: a pair switched off here must stop being offerable there without
      // a reload.
      void queryClient.invalidateQueries({ queryKey: agentKeys.models })
    },
  })
}

/** Apply one availability decision to the full live filtered Ledger catalogue. */
export const useSetDeploymentModelsEnabled = (teamId?: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: DeploymentModelCatalogFilters & { enabled: boolean }) =>
      apiClient.patch<SetDeploymentModelsEnabledResult>(
        teamId
          ? `/api/teams/${encodeURIComponent(teamId)}/inference/model-catalog/bulk`
          : '/api/inference/model-catalog/bulk',
        input,
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: inferenceModelKeys.all })
      void queryClient.invalidateQueries({ queryKey: agentKeys.models })
    },
  })
}

/**
 * Send one real prompt to one exact pair.
 *
 * The call is billed — it is an ordinary inference call carrying the owner's
 * own attribution — and a provider refusal comes back as a *result* with the
 * provider's own words, never as a thrown error, so the page can tell a bad key
 * from a retired model from a timeout.
 */
export const useTestDeploymentModel = () => {
  const apiClient = useApiClient()

  return useMutation({
    mutationFn: (input: { model: string; provider: string }) =>
      apiClient.post<InferenceModelTestResult>('/api/inference/models/test', input),
  })
}
