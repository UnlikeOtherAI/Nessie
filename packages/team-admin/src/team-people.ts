import { TeamScopeError } from '@nessie/db'
import { freshTeamAuthority, readCurrentTeamDirectory, type TeamDirectoryMember } from '@nessie/runtime'

/** Product presenters use only the original team's live directory, never User profile joins. */
export const readTeamPeople = async (organizationId: string): Promise<ReadonlyMap<string, TeamDirectoryMember>> => {
  const authority = await freshTeamAuthority()
  if (authority.scope.organizationId !== organizationId) throw new TeamScopeError()
  return new Map((await readCurrentTeamDirectory()).map((member) => [member.userId, member]))
}

export const UNAVAILABLE_TEAM_PERSON = 'Unavailable person'
