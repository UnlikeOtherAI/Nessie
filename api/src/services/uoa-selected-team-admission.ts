import type { PrismaClient } from '@prisma/client'
import type { UoaRequestAuthorization } from './uoa-request-authorization.js'

/** A live organisation role never grants a sibling team's product data. */
export const admitsUoaSelectedTeam = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string | null | undefined },
  authorization: UoaRequestAuthorization,
): Promise<boolean> => {
  if (authorization.status !== 'allowed' || !input.teamId) return false
  const team = await prisma.team.findFirst({
    where: { id: input.teamId, project: { organizationId: input.organizationId }, systemManaged: false },
    select: { externalTeamId: true, organizationWide: true },
  })
  return Boolean(team && (team.organizationWide || team.externalTeamId
    && authorization.externalTeamIds?.includes(team.externalTeamId)))
}
