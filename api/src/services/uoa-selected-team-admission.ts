import type { PrismaClient } from '@prisma/client'
import type { UoaRequestAuthorization } from './uoa-request-authorization.js'

/** A live organisation role never grants a sibling team's product data. */
export const admitsUoaSelectedTeam = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId?: string | null },
  authorization: UoaRequestAuthorization,
): Promise<boolean> => {
  if (authorization.status !== 'allowed' || !input.teamId) return false
  const team = await prisma.team.findFirst({
    where: { id: input.teamId, project: { organizationId: input.organizationId }, systemManaged: false },
    select: { externalTeamId: true },
  })
  // `organizationWide` is a Nessie content-sharing setting, not a UOA
  // membership grant. A bound team is admitted only by its exact live UOA
  // team binding; an absent binding or roster membership fails closed.
  return Boolean(team?.externalTeamId && authorization.externalTeamIds?.includes(team.externalTeamId))
}
