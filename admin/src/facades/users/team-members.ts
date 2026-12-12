import { useQuery } from '@tanstack/react-query'
import type { MemberRosterPage, TeamMemberRecord } from '@nessie/schemas'
import { teamKeys } from '../team/keys'
import { useApiClient } from '../../providers/ApiClientProvider'

/**
 * The working team's people on an UnlikeOtherAI session, as the knowledge
 * sharing dialogs read them. `GET /api/v1/identity/teams/members` answers one page of the
 * provider's roster as `{ items, permissions }`; the dialogs need the people
 * alone, so this hands them `items`. Every record is served live from UOA and
 * nothing is persisted locally. People are addressed by their UOA subject,
 * never a local user id; `userId` is the local id a grant names, where one
 * exists.
 *
 * Admin › People does not read this: it reads the people model
 * (`GET /api/v1/identity/people`) through `./member-roster`, which names its team.
 */
export const useTeamMembers = (enabled = true) => {
  const apiClient = useApiClient()

  return useQuery({
    enabled,
    queryFn: () => apiClient.get<MemberRosterPage<TeamMemberRecord>>('/api/v1/identity/teams/members'),
    queryKey: teamKeys.members,
    select: (page): TeamMemberRecord[] => page.items,
  })
}
