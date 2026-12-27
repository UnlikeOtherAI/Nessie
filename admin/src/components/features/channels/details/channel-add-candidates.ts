import type { ChannelRecord, UserRecord } from '../../../../lib/api-client'

/**
 * Candidates offered by `Add people` in a room. A guest of the team may only
 * join rooms inside projects they already belong to (docs/standards/project-guests.md),
 * so standalone rooms and projects outside the guest's membership never offer them.
 */
export const filterChannelAddCandidates = (
  allUsers: readonly UserRecord[],
  input: {
    channel: Pick<ChannelRecord, 'projectId' | 'scope'>
    currentUserId: string
    projectMemberIds: ReadonlySet<string> | null
  },
): UserRecord[] => {
  const isProjectChannel = input.channel.scope === 'project' && Boolean(input.channel.projectId)
  return allUsers.filter((person) => {
    if (person.id === input.currentUserId || person.deactivatedAt) return false
    if (!person.guest) return true
    return isProjectChannel && input.projectMemberIds !== null && input.projectMemberIds.has(person.id)
  })
}
