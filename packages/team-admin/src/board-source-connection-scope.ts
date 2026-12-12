import type { Prisma, PrismaClient } from '@prisma/client'
import { projectOwningTeamId } from '@nessie/db'

/** Repair visibility is product scope only. It never supplies a missing human grant. */
export const boardConnectionInSelectedTeam = async (
  db: PrismaClient | Prisma.TransactionClient,
  connection: { id: string; organizationId: string; ownerUserId: string; selectedTeamId: string | null },
  input: { organizationId: string; teamId: string; userId: string },
): Promise<boolean> => {
  if (connection.organizationId !== input.organizationId) return false
  if (connection.selectedTeamId) return connection.selectedTeamId === input.teamId
  if (connection.ownerUserId !== input.userId) return false
  const sources = await db.boardSource.findMany({ where: { connectionId: connection.id },
    select: { organizationId: true, projectId: true } })
  for (const source of sources) {
    if (source.organizationId !== input.organizationId
      || await projectOwningTeamId(db, source.projectId) !== input.teamId) return false
  }
  return true
}
