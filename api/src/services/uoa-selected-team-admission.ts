import type { PrismaClient } from '@prisma/client'
import { isFullUoaRole } from '@nessie/schemas'
import type { UoaRequestAuthorization } from './uoa-request-authorization.js'

/**
 * A live organisation role never grants a sibling team's product data, and the
 * team is admitted only when the role in that exact team makes the person a
 * member: a member of one team who is a guest in another enters only the first.
 */
export const admitsUoaSelectedTeam = async (
  prisma: Pick<PrismaClient, 'team'>,
  input: { organizationId: string; externalOrganizationId: string; teamId?: string | null },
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
  return Boolean(team?.externalTeamId && authorization.externalTeamIds.includes(team.externalTeamId)
    && isFullUoaRole(authorization.teamRoles?.[team.externalTeamId]))
}
