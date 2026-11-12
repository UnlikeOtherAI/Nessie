import { useQuery } from '@tanstack/react-query'
import { teamKeys } from '../team/keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import { readFullTeamRoster } from './full-team-roster'

/**
 * The working team's people on an UnlikeOtherAI session, as the knowledge
 * sharing dialogs read them. Follow the bounded complete-roster reader so
 * selectors include later pages and reject incomplete responses.
 * Every record is served live from UOA and
 * nothing is persisted locally. People are addressed by their UOA subject,
 * never a local user id; `userId` is the local id a grant names, where one
 * exists.
 *
 * Admin › People does not read this: it reads the people model
 * (`GET /api/people`) through `./member-roster`, which names its team.
 */
export const useTeamMembers = (enabled = true) => {
  const apiClient = useApiClient()

  return useQuery({
    enabled,
    queryFn: () => readFullTeamRoster(apiClient, 'ACTIVE'),
    queryKey: teamKeys.members,
  })
}

/** Complete live UOA roster for controls that must name every selected-team member. */
export const useFullTeamRoster = (teamId: string | null, status: 'ACTIVE' | 'all', enabled = true) => {
  const apiClient = useApiClient()
  return useQuery({ enabled: enabled && Boolean(teamId), queryKey: teamKeys.fullRoster(teamId, status),
    queryFn: () => readFullTeamRoster(apiClient, status) })
}
