import { useQuery } from '@tanstack/react-query'
import type { MemberRosterPage, TeamMemberRecord } from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { teamKeys } from '../team/keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useApiQuery } from '../shared/api-hooks'

/**
 * The working team's people on an UnlikeOtherAI session, as the knowledge
 * sharing dialogs read them. `GET /api/v1/identity/team/members` answers one page of the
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
    queryFn: () => apiClient.get<MemberRosterPage<TeamMemberRecord>>('/api/v1/identity/team/members'),
    queryKey: teamKeys.members,
    select: (page): TeamMemberRecord[] => page.items,
  })
}

/** Whether the signed-in person may add people to the working team, as its roster answers. */
export const useMayInviteToTeam = (enabled = true): boolean => {
  const apiClient = useApiClient()

  return useQuery({
    enabled,
    queryFn: () => apiClient.get<MemberRosterPage<TeamMemberRecord>>('/api/v1/identity/team/members'),
    queryKey: teamKeys.members,
    select: (page): boolean => page.permissions.addMember,
  }).data === true
}

/** Complete live UOA roster for controls that must name every selected-team member. */
export const useFullTeamRoster = (teamId: string | null, status: 'ACTIVE' | 'all', enabled = true) =>
  useApiQuery<TeamMemberRecord[]>({
    enabled: enabled && Boolean(teamId),
    queryKey: teamKeys.fullRoster(teamId, status),
    queryFn: async (apiClient) => {
      const people: TeamMemberRecord[] = []
      const cursors = new Set<string>()
      let cursor: string | undefined
      for (let page = 0; page < 50; page += 1) {
        const url = withQueryParams('/api/v1/identity/team/members', { status, limit: 100, cursor })
        const result = await apiClient.getPage<MemberRosterPage<TeamMemberRecord>>(url)
        people.push(...result.data.items)
        if (!result.meta?.hasMore) return people
        const next = result.meta.nextCursor
        if (!next || cursors.has(next)) break
        cursors.add(next)
        cursor = next
      }
      throw new Error('Team roster is incomplete')
    },
  })
