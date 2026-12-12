import type { AutomaticMembershipResponse } from '@nessie/schemas'
import type { ApiClient } from '../../lib/api-client'
import { automaticMembershipKeys } from './keys'
import { withTeamTarget } from '../users/member-roster'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'

export type AutomaticMembershipScope = 'organization' | 'team'

const ORG_PATH = '/api/v1/identity/organization/automatic-membership'
const TEAM_PATH = '/api/v1/identity/team/automatic-membership'
const POLL_INTERVAL_MS = 4_000

const basePath = (scope: AutomaticMembershipScope, teamId: string | undefined): string =>
  scope === 'organization' ? ORG_PATH : withTeamTarget(TEAM_PATH, teamId)

export const useAutomaticMembership = (
  scope: AutomaticMembershipScope,
  enabled = true,
  teamId?: string,
) => {
  const team = scope === 'team' ? teamId : undefined
  return useApiQuery<AutomaticMembershipResponse>({
    enabled,
    path: basePath(scope, team),
    queryKey: automaticMembershipKeys.forScope(scope, team),
    refetchInterval: (query) => (
      query.state.data?.domains.some(
        (domain) => domain.reconciliation?.status === 'queued' || domain.reconciliation?.status === 'running',
      ) ? POLL_INTERVAL_MS : false
    ),
  })
}

const useAutomaticMembershipMutation = <TInput, TResult>(
  mutationFn: (api: ApiClient, input: TInput) => Promise<TResult>,
) => useApiMutation<TResult, TInput>({ invalidate: [automaticMembershipKeys.all], mutationFn })

export const useSetAutomaticMembershipEnabled = () =>
  useAutomaticMembershipMutation<{ enabled: boolean }, { enabled: boolean }>((api, input) =>
    api.put(`${ORG_PATH}/enabled`, input))

export const useAddAutomaticMembershipDomain = () =>
  useAutomaticMembershipMutation<{ domain: string }, { id: string; domain: string }>((api, input) =>
    api.post(`${ORG_PATH}/domains`, input))

export const useVerifyAutomaticMembershipDomain = () =>
  useAutomaticMembershipMutation<{ id: string }, { kind: string }>((api, input) =>
    api.post(`${ORG_PATH}/domains/${input.id}/verify`))

export const useRotateAutomaticMembershipChallenge = () =>
  useAutomaticMembershipMutation<{ id: string }, { challenge: string }>((api, input) =>
    api.post(`${ORG_PATH}/domains/${input.id}/rotate-challenge`))

export const useSetAutomaticMembershipDomainStatus = () =>
  useAutomaticMembershipMutation<{ id: string; status: 'active' | 'suspended' }, { status: string }>((api, input) =>
    api.patch(`${ORG_PATH}/domains/${input.id}`, { status: input.status }))

export const useRevokeAutomaticMembershipDomain = () =>
  useAutomaticMembershipMutation<{ id: string }, { ok: boolean }>((api, input) =>
    api.delete(`${ORG_PATH}/domains/${input.id}`))

export const useSetAutomaticMembershipTeams = () =>
  useAutomaticMembershipMutation<{ id: string; teamIds: string[] }, { added: number }>((api, input) =>
    api.put(`${ORG_PATH}/domains/${input.id}/teams`, { teamIds: input.teamIds }))

export const useSetTeamAutomaticMembership = (teamId?: string) =>
  useAutomaticMembershipMutation<{ id: string; enabled: boolean }, { enabled: boolean }>((api, input) =>
    api.put(withTeamTarget(`${TEAM_PATH}/domains/${input.id}`, teamId), { enabled: input.enabled }))

export const useReauthorizeAutomaticMembershipRule = (scope: AutomaticMembershipScope, teamId?: string) =>
  useAutomaticMembershipMutation<{ ruleId: string }, { ok: boolean }>((api, input) => api.post(
    scope === 'organization'
      ? `${ORG_PATH}/rules/${input.ruleId}/reauthorize`
      : withTeamTarget(`${TEAM_PATH}/rules/${input.ruleId}/reauthorize`, teamId),
  ))

export const useStartAutomaticMembershipReconciliation = () =>
  useAutomaticMembershipMutation<{ id: string }, { id?: string; started: boolean }>((api, input) =>
    api.post(`${ORG_PATH}/domains/${input.id}/reconciliations`))

export const useCancelAutomaticMembershipReconciliation = () =>
  useAutomaticMembershipMutation<{ reconciliationId: string }, { ok: boolean }>((api, input) =>
    api.delete(`${ORG_PATH}/reconciliations/${input.reconciliationId}`))
