import type { Prisma, PrismaClient } from '@prisma/client'
import { isAdminRole } from '@nessie/schemas'
import { requireAdmittedTeamScope } from '@nessie/db'
import { currentTeamAuthority } from '@nessie/runtime'

type Client = PrismaClient | Prisma.TransactionClient

/** Live membership governs sharing, including every command and presence read. */
export const resolveExecutorSharedAccess = async (
  prisma: Client, executorId: string, userId: string, projectId?: string | null,
): Promise<{ use: boolean; admin: boolean }> => {
  const scope = requireAdmittedTeamScope()
  const authority = currentTeamAuthority()
  if (scope.principalKind !== 'user' || scope.principalId !== userId || !authority) return { use: false, admin: false }
  const sharing = await prisma.executorTeamAccess.findFirst({
    where: { executorId, teamId: scope.teamId },
    include: {
      executor: { select: { projectAccess: { select: {
        projectId: true, project: { select: { members: { where: { userId }, select: { userId: true } } } },
      } } } },
    },
  })
  if (!sharing) return { use: false, admin: false }
  const projects = sharing.executor.projectAccess
  const admin = Boolean(isAdminRole(authority.teamRole) && (sharing.everyone || projects.length > 0))
  return {
    admin,
    use: admin || sharing.everyone || projects.some((entry) =>
      entry.project.members.length > 0 && (projectId === undefined || entry.projectId === projectId)),
  }
}

/** ACLs refine the admitted team; neither membership nor admin expands its boundary. */
export const executorSharingVisibility = (userId: string): Prisma.ExecutorWhereInput => {
  const scope = requireAdmittedTeamScope()
  const authority = currentTeamAuthority()
  if (scope.principalKind !== 'user' || scope.principalId !== userId || !authority) return { id: { in: [] } }
  return { organizationId: scope.organizationId, teamId: scope.teamId, OR: [
    { teamAccess: { everyone: true, teamId: scope.teamId } },
    { projectAccess: { some: { project: { members: { some: { userId } } } } } },
    ...(isAdminRole(authority.teamRole) ? [{ teamAccess: { teamId: scope.teamId,
      OR: [{ everyone: true }, { executor: { projectAccess: { some: {} } } }] } }] : []),
  ] }
}
