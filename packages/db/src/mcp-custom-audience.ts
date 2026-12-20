import type { PrismaClient } from '@prisma/client'

type CustomAudienceReader = Pick<PrismaClient, 'mcpServerInstance'>

/** Call only after admitting current membership of this team. Project IDs must be actual memberships. */
export async function listCustomConnectorScopes(prisma: CustomAudienceReader, input: {
  organizationId: string
  teamId: string
  userId: string
  memberProjectIds: string[]
  manageTeam?: boolean
  guest?: boolean
}) {
  const { organizationId, teamId, userId, memberProjectIds, manageTeam, guest } = input
  const where = { scopeType: 'custom' as const, organizationId, audienceTeamId: teamId }
  const [readable, manageable] = await Promise.all([
    prisma.mcpServerInstance.findMany({ where: { ...where, OR: [
      { installedBy: userId }, { audienceUserIds: { has: userId } },
      ...(memberProjectIds.length ? [
        ...(!guest ? [{ audienceAllProjects: true }] : []),
        { audienceProjectIds: { hasSome: memberProjectIds } },
      ] : []),
    ] }, select: { id: true } }),
    prisma.mcpServerInstance.findMany({
      where: { ...where, ...(manageTeam ? {} : { installedBy: userId }) }, select: { id: true },
    }),
  ])
  return { customScopeIds: readable.map(row => row.id), managedCustomScopeIds: manageable.map(row => row.id) }
}
