import type { Prisma, PrismaClient } from '@prisma/client'
import { isSelectedTeam, projectInTeamWhere, selectedTeamIdOf } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'

/** Pairing fixes the connection's team before ownership or sharing grants access. */
export const executorInSelectedTeamWhere = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  tenant: AuthorizedActionContext['tenant'],
): Promise<Prisma.ExecutorWhereInput> => {
  const teamId = selectedTeamIdOf(tenant)
  if (!isSelectedTeam(teamId)) return { id: { in: [] } }
  const team = await prisma.team.findFirst({
    where: { id: teamId, systemManaged: false, project: { organizationId: tenant.organizationId } },
    select: { externalTeamId: true },
  })
  if (!team) return { id: { in: [] } }
  return { OR: [
    { pairingTeamId: { in: [teamId, ...(team.externalTeamId ? [team.externalTeamId] : [])] } },
    // Older connections can have an explicit sharing/project team instead of a pairing reference.
    // An unplaced personal connection never becomes visible in every team.
    { pairingTeamId: null, OR: [
      { teamAccess: { teamId } },
      { teamAccess: null, project: { is: projectInTeamWhere(teamId) } },
    ] },
  ] }
}
