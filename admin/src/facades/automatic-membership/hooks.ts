import { useLayerRead } from '../../providers/LayerReadActivityProvider'
/**
 * Automatic team access after sign-in — the facade both surfaces read through.
 *
 * The read is parameterised by scope, because the organisation and team
 * endpoints answer the same shape from different subsets of the data. The
 * mutations are not: every one of them except the team toggle and the team's
 * repair is an organisation-level act, so its path is fixed and a scope
 * argument would only be a place to make a mistake.
 *
 * A team's reads and writes name the team (`?team=<id>`), the way the team
 * roster's do: Admin › People offers a team's rules on every team the viewer
 * administers, not only the one they are working in. With no team named, the
 * working team is meant.
 *
 * Nothing is optimistic. DNS results and UOA's verdict are the authority, so
 * every mutation invalidates and re-reads rather than guessing.
 */

import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import type { AutomaticMembershipResponse } from '@nessie/schemas'

import { automaticMembershipKeys } from './keys'
import { withTeamTarget } from '../users/member-roster'
import { useApiClient } from '../../providers/ApiClientProvider'

export type AutomaticMembershipScope = 'organization' | 'team'

const ORG_PATH = '/api/organization/automatic-membership'
const TEAM_PATH = '/api/team/automatic-membership'

const basePath = (scope: AutomaticMembershipScope, teamId: string | undefined): string =>
  scope === 'organization' ? ORG_PATH : withTeamTarget(TEAM_PATH, teamId)

/**
 * A reconciliation run is the one thing here that changes without the person
 * doing anything, so the query polls while one is active and stops when it is
 * not. No realtime event is added: `WsEventSchema` is a closed union, so a new
 * event would be a schema change plus a scope decision plus a client
 * subscription, for a counter that settles in minutes.
 */
const POLL_INTERVAL_MS = 4_000

export const useAutomaticMembership = (
  scope: AutomaticMembershipScope,
  enabled = true,
  teamId?: string,
) => {
  const apiClient = useApiClient()
  const team = scope === 'team' ? teamId : undefined

  const layerEnabled = useLayerRead(automaticMembershipKeys.forScope(scope, team), enabled)
  return useQuery<AutomaticMembershipResponse>({
    enabled: layerEnabled,
    // Never another team's rules while this team's load: each row's toggle and
    // Re-authorize write to the team on screen, so a row carried over from the
    // previous team would act on this one under that one's name.
    placeholderData: undefined,
    queryFn: () => apiClient.get(basePath(scope, team)),
    queryKey: automaticMembershipKeys.forScope(scope, team),
    refetchInterval: (query) => {
      const running = query.state.data?.domains.some(
        (domain) => domain.reconciliation?.status === 'queued'
          || domain.reconciliation?.status === 'running',
      )
      return running ? POLL_INTERVAL_MS : false
    },
  })
}

/**
 * Both scopes' keys are invalidated on every success, deliberately: an
 * organisation admin detaching a team changes what that team's own tab shows.
 */
const useAutomaticMembershipMutation = <TInput, TResult>(
  run: (apiClient: ReturnType<typeof useApiClient>, input: TInput) => Promise<TResult>,
) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: TInput) => run(apiClient, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: automaticMembershipKeys.all })
    },
  })
}

export const useSetAutomaticMembershipEnabled = () =>
  useAutomaticMembershipMutation<{ enabled: boolean }, { enabled: boolean }>(
    (apiClient, input) => apiClient.put(`${ORG_PATH}/enabled`, input),
  )

export const useAddAutomaticMembershipDomain = () =>
  useAutomaticMembershipMutation<{ domain: string }, { id: string; domain: string }>(
    (apiClient, input) => apiClient.post(`${ORG_PATH}/domains`, input),
  )

export const useVerifyAutomaticMembershipDomain = () =>
  useAutomaticMembershipMutation<{ id: string }, { kind: string }>(
    (apiClient, input) => apiClient.post(`${ORG_PATH}/domains/${input.id}/verify`),
  )

export const useRotateAutomaticMembershipChallenge = () =>
  useAutomaticMembershipMutation<{ id: string }, { challenge: string }>(
    (apiClient, input) => apiClient.post(`${ORG_PATH}/domains/${input.id}/rotate-challenge`),
  )

export const useSetAutomaticMembershipDomainStatus = () =>
  useAutomaticMembershipMutation<{ id: string; status: 'active' | 'suspended' }, { status: string }>(
    (apiClient, input) =>
      apiClient.patch(`${ORG_PATH}/domains/${input.id}`, { status: input.status }),
  )

export const useRevokeAutomaticMembershipDomain = () =>
  useAutomaticMembershipMutation<{ id: string }, { ok: boolean }>(
    (apiClient, input) => apiClient.delete(`${ORG_PATH}/domains/${input.id}`),
  )

export const useSetAutomaticMembershipTeams = () =>
  useAutomaticMembershipMutation<{ id: string; teamIds: string[] }, { added: number }>(
    (apiClient, input) =>
      apiClient.put(`${ORG_PATH}/domains/${input.id}/teams`, { teamIds: input.teamIds }),
  )

/** The team surface's single toggle: the team on screen, on or off, for one domain. */
export const useSetTeamAutomaticMembership = (teamId?: string) =>
  useAutomaticMembershipMutation<{ id: string; enabled: boolean }, { enabled: boolean }>(
    (apiClient, input) =>
      apiClient.put(withTeamTarget(`${TEAM_PATH}/domains/${input.id}`, teamId), {
        enabled: input.enabled,
      }),
  )

/**
 * Scoped, unlike the other mutations: a team administrator repairs a rule of
 * the team on screen through the team route, because the organisation one is
 * organisation-admin gated and would only ever refuse them.
 */
export const useReauthorizeAutomaticMembershipRule = (
  scope: AutomaticMembershipScope,
  teamId?: string,
) =>
  useAutomaticMembershipMutation<{ ruleId: string }, { ok: boolean }>(
    (apiClient, input) => apiClient.post(
      scope === 'organization'
        ? `${ORG_PATH}/rules/${input.ruleId}/reauthorize`
        : withTeamTarget(`${TEAM_PATH}/rules/${input.ruleId}/reauthorize`, teamId),
    ),
  )

export const useStartAutomaticMembershipReconciliation = () =>
  useAutomaticMembershipMutation<{ id: string }, { id?: string; started: boolean }>(
    (apiClient, input) => apiClient.post(`${ORG_PATH}/domains/${input.id}/reconciliations`),
  )

export const useCancelAutomaticMembershipReconciliation = () =>
  useAutomaticMembershipMutation<{ reconciliationId: string }, { ok: boolean }>(
    (apiClient, input) =>
      apiClient.delete(`${ORG_PATH}/reconciliations/${input.reconciliationId}`),
  )
