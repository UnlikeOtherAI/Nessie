import type { PrismaClient } from '@prisma/client'
import { currentAdmittedTeamScope } from '@nessie/db'

/** Resolve an explicit Project under its canonical real Team and current admission. */
export const resolveTeamProject = async (
  prisma: PrismaClient,
  input: { organizationId: string; projectId: string; teamId: string },
): Promise<{ organizationId: string; projectId: string; teamId: string } | null> => {
  const scope = currentAdmittedTeamScope()
  if (!scope || scope.organizationId !== input.organizationId || scope.teamId !== input.teamId) return null
  const project = await prisma.project.findFirst({
    where: { id: input.projectId, organizationId: scope.organizationId, teamId: scope.teamId, deletedAt: null },
    select: { id: true },
  })
  return project ? { organizationId: scope.organizationId, projectId: project.id, teamId: scope.teamId } : null
}
