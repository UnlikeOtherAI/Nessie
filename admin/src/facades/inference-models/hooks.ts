import { useMutation, useQueryClient } from '@tanstack/react-query'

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

/**
 * The wire shape runs speak to a pair: Ledger's Chat Completions route, or
 * its Anthropic Messages route, on which the request carries prompt-cache
 * breakpoints. Decided per pair by the organisation.
 */
export type ModelRequestShape = 'chat-completions' | 'anthropic-messages'

export type DeploymentModelRecord = {
  /** Agents in this organisation currently pinned to this exact pair. */
  agentCount: number
  description?: string
  displayName: string
  enabled: boolean
  /** False means "no local decision yet" — the Ledger default applies. */
  hasLocalDecision: boolean
  model: string
  provider: string
  providerDisplayName: string
  /**
   * The shape runs take, or null when Ledger serves the pair only as
   * Anthropic Messages and nobody has chosen it yet — such a pair is offered
   * to no agent until the choice is made.
   */
  requestShape: ModelRequestShape | null
  /** The shapes Ledger serves this pair on, Chat Completions first. */
  requestShapes: ModelRequestShape[]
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
  usePagedList<DeploymentModelRecord>({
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

/**
 * Decide how runs reach one pair. An organisation decision, so there is no
 * team variant: a team narrows availability, never the wire.
 */
export const useSetDeploymentModelRequestShape = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: { model: string; provider: string; requestShape: ModelRequestShape }) =>
      apiClient.patch<DeploymentModelRecord>('/api/inference/model-catalog/request-shape', input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: inferenceModelKeys.all })
      // A pair Ledger serves only as Messages joins the picker the moment its
      // shape is chosen.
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
