import { useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  AddGuidanceLineBody,
  GuidanceLine,
  MemberAgentHours,
  MemberAllowedAgents,
  MemberGuidance,
  SupervisedMembersGuidance,
  UpdateGuidanceLineBody,
  UpdateMemberAgentHoursBody,
  UpdateMemberAllowedAgentsBody,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useMutation } from '../../providers/useContentMutation'
import { memberRulesKeys } from './keys'

/**
 * A member's agent rules in the team the session is working in
 * (docs/standards/member-agent-rules.md): guidance, the list for every
 * supervised member, agent hours and the agents a supervised member may use.
 * The routes decide who may read and change them; these hooks only call them.
 */

const memberPath = (userId: string): string => `/api/v1/identity/people/${encodeURIComponent(userId)}`

const useSessionTeamId = (): string => useAuthSession().me?.context.teamId ?? ''

/** Which guidance list a change is for. */
export type GuidanceList = { kind: 'member'; userId: string } | { kind: 'supervised' }

const listPath = (list: GuidanceList): string =>
  list.kind === 'member' ? `${memberPath(list.userId)}/guidance` : '/api/v1/identity/supervision/guidance'

export const useMemberGuidance = (userId: string | null, enabled = true) => {
  const api = useApiClient()
  const teamId = useSessionTeamId()
  return useQuery<MemberGuidance>({
    enabled: Boolean(userId && teamId) && enabled,
    queryKey: memberRulesKeys.guidance(teamId, userId ?? ''),
    queryFn: () => api.get(`${memberPath(userId ?? '')}/guidance`),
  })
}

export const useSupervisedMembersGuidance = (enabled = true) => {
  const api = useApiClient()
  const teamId = useSessionTeamId()
  return useQuery<SupervisedMembersGuidance>({
    enabled: Boolean(teamId) && enabled,
    queryKey: memberRulesKeys.supervisedGuidance(teamId),
    queryFn: () => api.get('/api/v1/identity/supervision/guidance'),
  })
}

/** Add, change and remove a line of one list; each refreshes that list. */
export const useGuidanceLineChanges = (list: GuidanceList) => {
  const api = useApiClient()
  const queryClient = useQueryClient()
  const teamId = useSessionTeamId()
  const key = list.kind === 'member' ? memberRulesKeys.guidance(teamId, list.userId)
    : memberRulesKeys.supervisedGuidance(teamId)
  const refresh = () => { void queryClient.invalidateQueries({ queryKey: key }) }
  const add = useMutation({
    mutationFn: (body: AddGuidanceLineBody) => api.post<GuidanceLine>(listPath(list), body),
    onSuccess: refresh,
  })
  const update = useMutation({
    mutationFn: ({ lineId, body }: { lineId: string; body: UpdateGuidanceLineBody }) =>
      api.patch<GuidanceLine>(`${listPath(list)}/${encodeURIComponent(lineId)}`, body),
    onSuccess: refresh,
  })
  const remove = useMutation({
    mutationFn: (lineId: string) => api.delete<{ id: string }>(`${listPath(list)}/${encodeURIComponent(lineId)}`),
    onSuccess: refresh,
  })
  return { add, update, remove }
}

export const useMemberAgentHours = (userId: string | null, enabled = true) => {
  const api = useApiClient()
  const teamId = useSessionTeamId()
  return useQuery<MemberAgentHours>({
    enabled: Boolean(userId && teamId) && enabled,
    queryKey: memberRulesKeys.hours(teamId, userId ?? ''),
    queryFn: () => api.get(`${memberPath(userId ?? '')}/agent-hours`),
  })
}

export const useUpdateMemberAgentHours = (userId: string) => {
  const api = useApiClient()
  const queryClient = useQueryClient()
  const teamId = useSessionTeamId()
  return useMutation({
    mutationFn: (body: UpdateMemberAgentHoursBody) => api.put<MemberAgentHours>(`${memberPath(userId)}/agent-hours`, body),
    onSuccess: (saved: MemberAgentHours) => {
      queryClient.setQueryData<MemberAgentHours>(memberRulesKeys.hours(teamId, userId),
        (current) => ({ ...current, ...saved }))
    },
  })
}

export const useMemberAllowedAgents = (userId: string | null, enabled = true) => {
  const api = useApiClient()
  const teamId = useSessionTeamId()
  return useQuery<MemberAllowedAgents>({
    enabled: Boolean(userId && teamId) && enabled,
    queryKey: memberRulesKeys.allowedAgents(teamId, userId ?? ''),
    queryFn: () => api.get(`${memberPath(userId ?? '')}/allowed-agents`),
  })
}

export const useUpdateMemberAllowedAgents = (userId: string) => {
  const api = useApiClient()
  const queryClient = useQueryClient()
  const teamId = useSessionTeamId()
  return useMutation({
    mutationFn: (body: UpdateMemberAllowedAgentsBody) =>
      api.put<MemberAllowedAgents>(`${memberPath(userId)}/allowed-agents`, body),
    onSuccess: (saved: MemberAllowedAgents) => {
      queryClient.setQueryData<MemberAllowedAgents>(memberRulesKeys.allowedAgents(teamId, userId),
        (current) => ({ ...current, ...saved }))
    },
  })
}
