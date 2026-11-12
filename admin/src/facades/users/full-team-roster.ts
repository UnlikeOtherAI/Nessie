import type { ApiClient } from '@nessie/client-core'
import type { MemberRosterPage, TeamMemberRecord } from '@nessie/schemas'

/** Return every selected-team member or fail; a partial roster must never look complete. */
export const readFullTeamRoster = async (
  apiClient: Pick<ApiClient, 'getPage'>,
  status: 'ACTIVE' | 'all',
): Promise<TeamMemberRecord[]> => {
  const people: TeamMemberRecord[] = []
  const subjects = new Set<string>()
  const cursors = new Set<string>()
  let cursor: string | undefined
  for (let page = 0; page < 50; page += 1) {
    const url = '/api/team/members?status=' + status + '&limit=100'
      + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '')
    const result = await apiClient.getPage<MemberRosterPage<TeamMemberRecord>>(url)
    for (const person of result.data.items) {
      if (subjects.has(person.uoaSub)) throw new Error('Team roster repeated a person')
      subjects.add(person.uoaSub)
      people.push(person)
    }
    if (result.meta?.hasMore === false) return people
    const next = result.meta?.nextCursor
    if (result.meta?.hasMore !== true || !next || cursors.has(next)) break
    cursors.add(next)
    cursor = next
  }
  throw new Error('Team roster is incomplete')
}
