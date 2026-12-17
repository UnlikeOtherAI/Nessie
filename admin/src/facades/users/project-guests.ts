import type { CreateGuestInvitationBody, SetGuestProjectsBody, TeamGuestsResponse } from '@nessie/schemas'

import type { ApiClient } from '../../lib/api-client'
import { teamKeys } from '../team/keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { invalidateRosters, withTeamTarget } from './member-roster'

/**
 * Project guests, from a team manager's side (docs/plans/2026-12-17-project-guests):
 * the team's guests with their projects, the projects the caller may share,
 * inviting one, changing their projects and removing them. Every call names
 * the team on screen, as the rest of Admin › People does.
 */

export const useTeamGuests = (teamId: string | undefined, enabled = true) =>
  useApiQuery({
    enabled,
    queryFn: (api) => api.getPage<TeamGuestsResponse>(withTeamTarget('/api/v1/identity/team/guests', teamId)),
    queryKey: teamKeys.guests(teamId ?? null),
  })

const useGuestMutation = <TInput>(run: (api: ApiClient, input: TInput) => Promise<unknown>) =>
  useApiMutation<unknown, TInput>({
    mutationFn: run,
    onSuccess: (_data, _input, { queryClient }) => invalidateRosters(queryClient),
  })

export const useInviteGuest = (teamId: string | undefined) =>
  useGuestMutation<CreateGuestInvitationBody>((api, input) =>
    api.post(withTeamTarget('/api/v1/identity/team/guest-invitations', teamId), input))

export const useSetGuestProjects = (teamId: string | undefined) =>
  useGuestMutation<SetGuestProjectsBody & { userId: string }>((api, { userId, projectIds }) =>
    api.put(withTeamTarget(`/api/v1/identity/team/guests/${encodeURIComponent(userId)}/projects`, teamId),
      { projectIds }))

export const useRemoveGuest = (teamId: string | undefined) =>
  useGuestMutation<{ uoaSub: string }>((api, { uoaSub }) =>
    api.delete(withTeamTarget(`/api/v1/identity/team/guests/${encodeURIComponent(uoaSub)}`, teamId)))
