import type { UoaPendingTeamInvite } from '@nessie/schemas'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useTeamSwitchNavigation } from '../../providers/useTeamSwitchNavigation'
import { alertKeys } from '../alerts/keys'
import { useApiMutation } from '../shared/api-hooks'

type AcceptTeamInvitationResponse = { ok: true; organizationId: string; teamId: string }
type TeamInvitationTarget = Pick<UoaPendingTeamInvite, 'inviteId' | 'organizationId' | 'teamId'>

/** One acceptance path shared by the switcher, bell, and full alerts page. */
export const useAcceptTeamInvitation = () => {
  const landInTeam = useTeamSwitchNavigation()
  const { switchUoaTeam } = useAuthSession()
  return useApiMutation<AcceptTeamInvitationResponse, TeamInvitationTarget>({
    invalidate: [alertKeys.all],
    mutationFn: async (apiClient, invite) => {
      const accepted = await apiClient.post<AcceptTeamInvitationResponse>(
        `/api/v1/identity/team/invitations/${encodeURIComponent(invite.inviteId)}/accept`,
        { organizationId: invite.organizationId, teamId: invite.teamId },
      )
      await switchUoaTeam({ organizationId: accepted.organizationId, teamId: accepted.teamId })
      await landInTeam(accepted.teamId)
      return accepted
    },
  })
}

export const useDeclineTeamInvitation = () =>
  useApiMutation<unknown, TeamInvitationTarget>({
    invalidate: [alertKeys.all],
    mutationFn: (apiClient, invite) =>
      apiClient.post(`/api/v1/identity/team/invitations/${encodeURIComponent(invite.inviteId)}/decline`, {
        organizationId: invite.organizationId,
        teamId: invite.teamId,
      }),
  })
