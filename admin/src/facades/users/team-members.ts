import { useQuery } from '@tanstack/react-query'
import type { TeamMembersResponse } from '@nessie/schemas'
import { teamKeys } from '../team/keys'
import { useApiClient } from '../../providers/ApiClientProvider'

/**
 * The working team's roster on an UnlikeOtherAI session, as the knowledge
 * sharing dialogs read it. Every record is served live from UOA and nothing is
 * persisted locally. People are addressed by their UOA subject, never a local
 * user id.
 *
 * Admin › People does not read this: it reads the people model
 * (`GET /api/people`) through `./member-roster`, which names its team.
 */
export const useTeamMembers = (enabled = true) => {
  const apiClient = useApiClient()

  return useQuery<TeamMembersResponse>({
    enabled,
    queryKey: teamKeys.members,
    queryFn: () => apiClient.get('/api/team/members'),
  })
}
