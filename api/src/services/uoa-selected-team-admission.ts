import type { PrismaClient } from '@prisma/client'
import { isFullUoaRole, isUoaGuestRole } from '@nessie/schemas'
import type { UoaRequestAuthorization } from './uoa-request-authorization.js'

/**
 * A live organisation role never grants a sibling team's product data, and the
 * team is admitted only on the role in that exact team. A guest of it is
 * admitted once their memberships were set up for that standing
 * (docs/standards/project-guests.md), and not after their access was ended here.
 */
export const admitsUoaSelectedTeam = async (
  prisma: Pick<PrismaClient, 'team'>,
  input: { organizationId: string; externalOrganizationId: string; teamId?: string | null; userId: string },
  authorization: UoaRequestAuthorization,
): Promise<boolean> => {
  if (authorization.status !== 'allowed' || !input.teamId || !input.externalOrganizationId
    || !Array.isArray(authorization.externalTeamIds)
    || !authorization.externalTeamIds.every((id) => typeof id === 'string' && id.length > 0)) return false
  const team = await prisma.team.findFirst({
    where: { id: input.teamId, externalOrgId: input.externalOrganizationId,
      project: { organizationId: input.organizationId }, systemManaged: false },
    select: { externalTeamId: true },
  })
  if (!team?.externalTeamId || !authorization.externalTeamIds.includes(team.externalTeamId)) return false
  const role = authorization.teamRoles?.[team.externalTeamId]
  if (isFullUoaRole(role)) return true
  const standingId = authorization.guest?.standingId
  return isUoaGuestRole(role) && !!standingId && await prisma.team.count({
    where: { id: input.teamId, guestSetups: { some: { userId: input.userId,
      standingId } } },
  }) > 0
}
