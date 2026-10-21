import { ApiClientError } from '@nessie/client-core'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import type {
  CreateMemberInvitationRequest,
  LocalPerson,
  LocalRosterPermissions,
  MemberInvitationTarget,
  MemberTeamAccessResponse,
  MemberRosterPermissions,
  PeopleRosterTeam,
  ProviderPerson,
  TeamInvitationRecord,
  TeamMemberCandidate,
} from '@nessie/schemas'

import { organizationKeys } from '../organization/keys'
import { teamKeys } from '../team/keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import { usePagedList } from '../pagination/usePagedList'
import { peopleKeys, userKeys } from './keys'

/**
 * Admin › People's reads and writes. The roster is the people read model
 * (`GET /api/people`) at both scopes; a team's roster is any team the address
 * names, so every team-scoped read and write here takes that team and sends it
 * as `?team=` — a change made on Sales' roster reaches Sales, not whichever
 * team the session happens to be working in.
 */

export type MemberRosterScope = 'organization' | 'team'

type PagedRoster<T, TPermissions> = { items: T[]; permissions: TPermissions }

type ProviderRosterPage = PagedRoster<ProviderPerson, MemberRosterPermissions> & {
  source: 'provider'
  team?: PeopleRosterTeam
}

type LocalRosterPage = PagedRoster<LocalPerson, LocalRosterPermissions> & {
  source: 'local'
  team?: PeopleRosterTeam
}

/** A team-scoped path with its team named; the organisation's needs none. */
export const withTeamTarget = (path: string, teamId: string | undefined): string => {
  if (!teamId) return path
  return `${path}${path.includes('?') ? '&' : '?'}team=${encodeURIComponent(teamId)}`
}

const rosterParams = (scope: MemberRosterScope, status: 'ACTIVE' | 'DEACTIVATED', teamId?: string) => ({
  status,
  ...(scope === 'team' && teamId ? { team: teamId } : {}),
})

/** The provider's roster, on an organisation bound to the sign-in provider. */
export const useMemberRoster = (
  scope: MemberRosterScope,
  status: 'ACTIVE' | 'DEACTIVATED',
  enabled = true,
  teamId?: string,
) =>
  usePagedList<ProviderPerson, ProviderRosterPage>({ preferenceKey: 'provider-people',
    enabled: enabled && (scope === 'organization' || Boolean(teamId)),
    items: (response) => response.items,
    params: rosterParams(scope, status, teamId),
    path: '/api/people',
    queryKey: peopleKeys.roster(scope, teamId ?? null),
  })

/**
 * The install's own roster, on an organisation with no sign-in provider. Same
 * read, same cache entry: the server's `source` says which one answered.
 */
export const useLocalRoster = (
  scope: MemberRosterScope,
  status: 'ACTIVE' | 'DEACTIVATED',
  enabled = true,
  teamId?: string,
  options: { limit?: number; paramPrefix?: string } = {},
) =>
  usePagedList<LocalPerson, LocalRosterPage>({ preferenceKey: 'local-people',
    enabled: enabled && (scope === 'organization' || Boolean(teamId)),
    items: (response) => response.items,
    ...(options.limit ? { limit: options.limit } : {}),
    ...(options.paramPrefix ? { paramPrefix: options.paramPrefix } : {}),
    params: rosterParams(scope, status, teamId),
    path: '/api/people',
    queryKey: peopleKeys.roster(scope, teamId ?? null),
  })

type InvitationPermissions = Pick<MemberRosterPermissions, 'addMember'> & {
  viewPendingInvitations: boolean
}

export const useMemberInvitations = (scope: MemberRosterScope, enabled = true, teamId?: string) =>
  usePagedList<TeamInvitationRecord, PagedRoster<TeamInvitationRecord, InvitationPermissions>>({
    preferenceKey: 'member-invitations',
    enabled: enabled && (scope === 'organization' || Boolean(teamId)),
    items: (response) => response.items,
    params: scope === 'team' && teamId ? { team: teamId } : {},
    path: scope === 'organization' ? '/api/organization/member-invitations' : '/api/team/invitations',
    queryKey: scope === 'organization'
      ? organizationKeys.memberRoster('invitations')
      : teamKeys.memberRoster('invitations'),
  })

export const useInvitationTargets = (enabled: boolean) =>
  usePagedList<MemberInvitationTarget, PagedRoster<MemberInvitationTarget, { createInvitation: boolean }>>({
    preferenceKey: 'invitation-targets',
    enabled,
    items: (response) => response.items,
    // The invite form offers "Select all"; the largest page keeps every
    // workspace a caller can administer on the one list it acts on.
    limit: 100,
    paramPrefix: 'invite-',
    path: '/api/organization/member-invitation-targets',
    queryKey: organizationKeys.invitationTargets,
  })

type CandidateEnvelope = PagedRoster<TeamMemberCandidate, {
  addMember: boolean
  searchMemberCandidates: boolean
}>

export const useTeamMemberCandidates = (query: string, enabled: boolean, teamId?: string) => {
  const api = useApiClient()
  const search = query.trim()
  return useQuery({
    enabled: enabled && search.length > 0,
    // The matches for the last few letters stay while the next ones load; a
    // roster is one team per mounted dialog, so this never crosses teams.
    placeholderData: keepPreviousData,
    queryFn: () => api.getPage<CandidateEnvelope>(withTeamTarget(
      `/api/team/members/candidates?q=${encodeURIComponent(search)}&limit=20`,
      teamId,
    )),
    queryKey: teamKeys.memberCandidates(teamId ? `${teamId}:${search}` : search),
  })
}

export const useMemberTeamAccess = (uoaSub: string | null, enabled: boolean) => {
  const api = useApiClient()
  return useQuery({
    enabled: enabled && uoaSub !== null,
    queryFn: () => {
      // `enabled` keeps react-query from calling this while `uoaSub` is null.
      if (uoaSub === null) {
        throw new Error('useMemberTeamAccess: queryFn ran without a uoaSub')
      }
      return api.getPage<MemberTeamAccessResponse>(
        `/api/organization/members/${encodeURIComponent(uoaSub)}/teams`,
      )
    },
    queryKey: organizationKeys.memberTeams(uoaSub ?? undefined),
  })
}

/** Every roster a write can change: the people model, both relays' lists, and the local directory. */
export const invalidateRosters = (queryClient: ReturnType<typeof useQueryClient>) => {
  void queryClient.invalidateQueries({ queryKey: peopleKeys.all })
  void queryClient.invalidateQueries({ queryKey: organizationKeys.members })
  void queryClient.invalidateQueries({ queryKey: teamKeys.members })
  void queryClient.invalidateQueries({ queryKey: teamKeys.invitations })
  void queryClient.invalidateQueries({ queryKey: userKeys.all })
}

/** Organisation invitations name the workspaces UOA refused on a partial send. */
export type MemberInvitationResult = {
  failedTeamIds?: string[]
  invitedTeamIds?: string[]
  ok: true
}

const useRosterMutation = <TInput, TResult = unknown>(
  run: (api: ReturnType<typeof useApiClient>, input: TInput) => Promise<TResult>,
  // A refusal that means the lists on screen are out of date, so they are read again.
  staleOnError?: (error: unknown) => boolean,
) => {
  const api = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: TInput) => run(api, input),
    onError: (error) => {
      if (staleOnError?.(error)) invalidateRosters(queryClient)
    },
    onSuccess: () => invalidateRosters(queryClient),
  })
}

export const useInviteMember = (scope: MemberRosterScope, teamId?: string) =>
  useRosterMutation<CreateMemberInvitationRequest & { teamIds?: string[] }, MemberInvitationResult>((api, input) =>
    api.post<MemberInvitationResult>(
      scope === 'organization'
        ? '/api/organization/member-invitations'
        : withTeamTarget('/api/team/invitations', teamId),
      input,
    ))

export const useAddTeamMember = (teamId?: string) =>
  useRosterMutation<{ uoaSub: string }>((api, input) =>
    api.post(withTeamTarget('/api/team/members', teamId), input))

export const useUpdateTeamMemberRole = (teamId?: string) =>
  useRosterMutation<{ role: string; uoaSub: string }>((api, input) =>
    api.put(
      withTeamTarget(`/api/team/members/${encodeURIComponent(input.uoaSub)}/role`, teamId),
      { role: input.role },
    ))

export const useRemoveTeamMember = (teamId?: string) =>
  useRosterMutation<{ uoaSub: string }>((api, input) =>
    api.delete(withTeamTarget(`/api/team/members/${encodeURIComponent(input.uoaSub)}`, teamId)))

/** Deactivation is organisation-wide upstream; the team only resolves which organisation. */
export const useSetMemberActivation = (teamId?: string) =>
  useRosterMutation<{ deactivated: boolean; uoaSub: string }>((api, input) =>
    api.post(
      withTeamTarget(
        `/api/team/members/${encodeURIComponent(input.uoaSub)}/${input.deactivated ? 'deactivate' : 'reactivate'}`,
        teamId,
      ),
      {},
    ))

/** UOA owns the organisation role vocabulary; callers pass only a live option. */
export const useUpdateOrganizationMemberRole = () =>
  useRosterMutation<{ role: string; uoaSub: string }>((api, input) =>
    api.put(`/api/organization/members/${encodeURIComponent(input.uoaSub)}/role`, { role: input.role }))

export const useUpdateMemberTeamAccess = () =>
  useRosterMutation<{ teamIds: string[]; uoaSub: string }>((api, input) =>
    api.put(`/api/organization/members/${encodeURIComponent(input.uoaSub)}/teams`, {
      teamIds: input.teamIds,
    }))

export const useMemberInvitationAction = (scope: MemberRosterScope, teamId?: string) =>
  useRosterMutation<{ action: 'resend' | 'revoke'; inviteId: string; teamId?: string }>((api, input) =>
    scope === 'team'
      ? api.post(
        withTeamTarget(`/api/team/invitations/${encodeURIComponent(input.inviteId)}/${input.action}`, teamId),
        {},
      )
      : api.post(`/api/organization/member-invitations/${encodeURIComponent(input.inviteId)}/${input.action}`, {
          teamId: input.teamId,
        }))

/**
 * A local install's Add to team: an existing member of the organisation, into
 * one of its teams. `409 USER_ALREADY_IN_TEAM` means somebody added them first,
 * so the lists are read again and they leave the people offered.
 */
export const useAddLocalTeamMember = (teamId: string) =>
  useRosterMutation<{ userId: string }>(
    (api, input) =>
      api.post(`/api/teams/${encodeURIComponent(teamId)}/members`, { role: 'member', userId: input.userId }),
    (error) => error instanceof ApiClientError && error.code === 'USER_ALREADY_IN_TEAM',
  )

export const useTransferOrganizationOwnership = () =>
  useRosterMutation<{ memberId: string }>((api, input) =>
    api.post('/api/organization/ownership-transfer', input))
