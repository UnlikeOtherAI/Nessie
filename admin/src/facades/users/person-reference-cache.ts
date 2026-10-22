import type { QueryClient } from '@tanstack/react-query'
import type { AgentRecord, ProjectMemberRecord, UserRecord } from '../../lib/api-client'
import type { AssignableUser } from '../tasks/hooks'
import type { MemberRosterPage, TeamMemberRecord } from '@nessie/schemas'
import { agentKeys } from '../agents/keys'
import { projectKeys } from '../projects/keys'
import { taskKeys } from '../tasks/keys'
import { teamKeys } from '../team/keys'
import { cacheTaskIdentityReferences } from '../tasks/identity-reference-cache'

/** Repair loaded name references; the owning product grants and assignments remain untouched. */
export const cachePersonReferences = (
  cache: QueryClient, id: string, row: UserRecord | null, subject: string, teamId?: string,
): void => {
  cacheTaskIdentityReferences(cache, 'user', id, row?.displayName ?? null)
  cache.setQueriesData<ProjectMemberRecord[]>({ queryKey: projectKeys.all,
    predicate: (query) => query.queryKey[2] === 'members',
  }, (rows) => rows?.map((member) => member.userId === id
    ? { ...member, displayName: row?.displayName ?? null, email: row?.email ?? null } : member))
  cache.setQueryData<AssignableUser[]>(taskKeys.assignees, (rows) => rows && (row
    ? rows.some((person) => person.id === id) ? rows.map((person) => person.id === id
      ? { ...person, displayName: row.displayName } : person) : [...rows, { id: row.id, displayName: row.displayName }]
    : rows.filter((person) => person.id !== id)))
  const agent = (record: AgentRecord): AgentRecord => record.owner?.userId === id
    ? { ...record, owner: { ...record.owner, displayName: row?.displayName ?? undefined,
      avatarAttachmentId: null } } : record
  for (const key of [agentKeys.all, agentKeys.allScopes]) {
    cache.setQueryData<AgentRecord[]>(key, (rows) => rows?.map(agent))
  }
  cache.setQueriesData<AgentRecord>({ queryKey: agentKeys.all,
    predicate: (query) => query.queryKey[2] === 'detail',
  }, (record) => record && agent(record))
  if (!teamId) return
  const patchRoster = (rows: TeamMemberRecord[]): TeamMemberRecord[] => {
    const remaining = rows.filter((person) => person.uoaSub !== subject)
    if (!row?.uoaSub) return remaining
    const previous = rows.find((person) => person.uoaSub === subject)
    return [...remaining, { ...previous, uoaSub: subject, userId: row.id,
      displayName: row.displayName ?? undefined, email: row.email ?? undefined,
      avatarImageUrl: undefined, status: 'ACTIVE' }]
  }
  cache.setQueryData<MemberRosterPage<TeamMemberRecord>>(teamKeys.members,
    (page) => page && { ...page, items: patchRoster(page.items) })
  cache.setQueriesData<TeamMemberRecord[]>({ queryKey: teamKeys.members,
    predicate: (query) => query.queryKey[2] === 'full' && query.queryKey[3] === teamId,
  }, (rows) => rows && patchRoster(rows))
}
