import type { Prisma, PrismaClient } from '@prisma/client'
import { executorInSelectedTeamWhere } from '@nessie/executor-manage'

/** A physical pool never expands a paired Computer's selected-team doorway. */
export const localInferenceHostTeamScope = async (
  prisma: PrismaClient | Prisma.TransactionClient, organizationId: string,
  teamId?: string | null): Promise<Prisma.LocalInferenceHostWhereInput> => {
  const scope = await executorInSelectedTeamWhere(prisma, { organizationId, teamId })
  return { OR: [{ transport: 'desktop' }, { executorId: { in:
    (await prisma.executor.findMany({ where: { organizationId, removedAt: null,
      status: { not: 'revoked' }, AND: [scope] }, select: { id: true } })).map(executor => executor.id) } }] }
}
