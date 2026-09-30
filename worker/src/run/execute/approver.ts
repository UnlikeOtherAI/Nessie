import type { PrismaClient } from '@prisma/client'
import { TeamScopeError } from '@nessie/db'
import { isActiveWorkerTeamMember } from '../../authority/team-directory.js'

/** Losing the required approver stops the request; it never widens its audience. */
export const liveApproverOrNull = async (
  _prisma: PrismaClient,
  input: { organizationId: string; userId: string | null | undefined },
): Promise<string | null> => {
  if (!input.userId) return null
  if (!await isActiveWorkerTeamMember(input.organizationId, input.userId)) {
    throw new TeamScopeError('The required approver is no longer available in this team.')
  }
  return input.userId
}
