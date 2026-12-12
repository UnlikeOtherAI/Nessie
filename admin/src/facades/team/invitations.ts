import { useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import type { UoaPendingTeamInvite } from '@nessie/schemas'
import { useTeamSwitchNavigation } from '../../providers/useTeamSwitchNavigation'
import { alertKeys } from '../alerts/keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'

type AcceptTeamInvitationResponse = {
  ok: true
  organizationId: string
  teamId: string
}
type TeamInvitationTarget = Pick<UoaPendingTeamInvite, 'inviteId' | 'organizationId' | 'teamId'>

/** One acceptance path shared by the switcher, bell, and full alerts page. */
export const useAcceptTeamInvitation = () => {
  const apiClient = useApiClient()
  const landInTeam = useTeamSwitchNavigation()
  const queryClient = useQueryClient()
  const { switchUoaTeam } = useAuthSession()

  return useMutation({
    mutationFn: async (invite: TeamInvitationTarget) => {
      const accepted = await apiClient.post<AcceptTeamInvitationResponse>(
        `/api/v1/identity/team/invitations/${encodeURIComponent(invite.inviteId)}/accept`,
        {
          organizationId: invite.organizationId,
          teamId: invite.teamId,
        },
      )
      await switchUoaTeam({
        organizationId: accepted.organizationId,
        teamId: accepted.teamId,
      })
      // Not a bare `/channels`: on a tenant host that would leave the accepted
      // team under the previous team's URL (providers/useTeamSwitchNavigation.ts).
      await landInTeam(accepted.teamId)
      return accepted
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: alertKeys.all })
    },
  })
}

export const useDeclineTeamInvitation = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (invite: TeamInvitationTarget) =>
      apiClient.post(`/api/v1/identity/team/invitations/${encodeURIComponent(invite.inviteId)}/decline`, {
        organizationId: invite.organizationId,
        teamId: invite.teamId,
      }),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: alertKeys.all }) },
  })
}
