import type { Prisma, PrismaClient } from '@prisma/client'

type LocalInferenceDb = PrismaClient | Prisma.TransactionClient

/** A physical pool never expands a paired Computer's selected-team doorway. */
export const localInferenceHostTeamScope = async (prisma: LocalInferenceDb, organizationId: string,
  teamId?: string | null): Promise<Prisma.LocalInferenceHostWhereInput> => {
  const team = teamId ? await prisma.team.findFirst({ where: { id: teamId,
    project: { organizationId } }, select: { externalTeamId: true } }) : null
  const references = teamId && team ? [teamId, ...(team.externalTeamId ? [team.externalTeamId] : [])] : []
  return {
    AND: [
      { OR: [{ transport: 'desktop' }, { executorId: { in: references.length ?
        (await prisma.executor.findMany({ where: { organizationId, removedAt: null,
          status: { not: 'revoked' }, OR: [{ pairingTeamId: { in: references } },
            { teamAccess: { teamId: teamId! } }] }, select: { id: true } })).map(executor => executor.id) : [] } }] },
      ...(teamId ? [{ OR: [{ personalTeamId: null }, { personalTeamId: teamId }] }] : [{ personalTeamId: null }]),
    ],
  }
}
