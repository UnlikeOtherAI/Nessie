import type {
  AddGuidanceLineBody,
  GuidanceLine,
  MemberAgentHours,
  MemberAllowedAgents,
  MemberGuidance,
  OwnAgentHours,
  SupervisedMembersGuidance,
  UpdateGuidanceLineBody,
  UpdateMemberAgentHoursBody,
  UpdateMemberAllowedAgentsBody,
} from '@nessie/schemas'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { memberRulesKeys } from './keys'

const memberPath = (userId: string): string => `/api/v1/identity/people/${encodeURIComponent(userId)}`
const useSessionTeamId = (): string => useAuthSession().me?.context.teamId ?? ''

/** Which guidance list a change is for. */
export type GuidanceList = { kind: 'member'; userId: string } | { kind: 'supervised' }

const listPath = (list: GuidanceList): string =>
  list.kind === 'member' ? `${memberPath(list.userId)}/guidance` : '/api/v1/identity/supervision/guidance'

export const useMemberGuidance = (userId: string | null, enabled = true) => {
  const teamId = useSessionTeamId()
  return useApiQuery<MemberGuidance>({
    enabled: Boolean(userId && teamId) && enabled,
    path: `${memberPath(userId ?? '')}/guidance`,
    queryKey: memberRulesKeys.guidance(teamId, userId ?? ''),
  })
}

export const useSupervisedMembersGuidance = (enabled = true) => {
  const teamId = useSessionTeamId()
  return useApiQuery<SupervisedMembersGuidance>({
    enabled: Boolean(teamId) && enabled,
    path: '/api/v1/identity/supervision/guidance',
    queryKey: memberRulesKeys.supervisedGuidance(teamId),
  })
}

/** Add, change and remove a line of one list; each refreshes that list. */
export const useGuidanceLineChanges = (list: GuidanceList) => {
  const teamId = useSessionTeamId()
  const key = list.kind === 'member'
    ? memberRulesKeys.guidance(teamId, list.userId)
    : memberRulesKeys.supervisedGuidance(teamId)
  const add = useApiMutation<GuidanceLine, AddGuidanceLineBody>({
    invalidate: [key],
    mutationFn: (api, body) => api.post<GuidanceLine>(listPath(list), body),
  })
  const update = useApiMutation<GuidanceLine, { lineId: string; body: UpdateGuidanceLineBody }>({
    invalidate: [key],
    mutationFn: (api, { lineId, body }) => api.patch<GuidanceLine>(`${listPath(list)}/${encodeURIComponent(lineId)}`, body),
  })
  const remove = useApiMutation<{ id: string }, string>({
    invalidate: [key],
    mutationFn: (api, lineId) => api.delete<{ id: string }>(`${listPath(list)}/${encodeURIComponent(lineId)}`),
  })
  return { add, update, remove }
}

export const useMemberAgentHours = (userId: string | null, enabled = true) => {
  const teamId = useSessionTeamId()
  return useApiQuery<MemberAgentHours>({
    enabled: Boolean(userId && teamId) && enabled,
    path: `${memberPath(userId ?? '')}/agent-hours`,
    queryKey: memberRulesKeys.hours(teamId, userId ?? ''),
  })
}

/**
 * The hours that apply to the reader and whether agents answer them now
 * (`GET /api/v1/identity/me/agent-hours`). Read again every few minutes, so a
 * screen left open learns that the hours opened or closed.
 */
export const useOwnAgentHours = (enabled = true) => {
  const teamId = useSessionTeamId()
  return useApiQuery<OwnAgentHours>({
    enabled: Boolean(teamId) && enabled,
    path: '/api/v1/identity/me/agent-hours',
    queryKey: memberRulesKeys.ownHours(teamId),
    refetchInterval: 5 * 60_000,
    staleTime: 60_000,
  })
}

export const useUpdateMemberAgentHours = (userId: string) => {
  const teamId = useSessionTeamId()
  return useApiMutation<MemberAgentHours, UpdateMemberAgentHoursBody>({
    mutationFn: (api, body) => api.put<MemberAgentHours>(`${memberPath(userId)}/agent-hours`, body),
    onSuccess: (saved, _body, { queryClient }) => {
      queryClient.setQueryData<MemberAgentHours>(
        memberRulesKeys.hours(teamId, userId), (current) => ({ ...current, ...saved }),
      )
    },
  })
}

export const useMemberAllowedAgents = (userId: string | null, enabled = true) => {
  const teamId = useSessionTeamId()
  return useApiQuery<MemberAllowedAgents>({
    enabled: Boolean(userId && teamId) && enabled,
    path: `${memberPath(userId ?? '')}/allowed-agents`,
    queryKey: memberRulesKeys.allowedAgents(teamId, userId ?? ''),
  })
}

export const useUpdateMemberAllowedAgents = (userId: string) => {
  const teamId = useSessionTeamId()
  return useApiMutation<MemberAllowedAgents, UpdateMemberAllowedAgentsBody>({
    mutationFn: (api, body) => api.put<MemberAllowedAgents>(`${memberPath(userId)}/allowed-agents`, body),
    onSuccess: (saved, _body, { queryClient }) => {
      queryClient.setQueryData<MemberAllowedAgents>(
        memberRulesKeys.allowedAgents(teamId, userId),
        (current) => ({ ...current, ...saved }),
      )
    },
  })
}
