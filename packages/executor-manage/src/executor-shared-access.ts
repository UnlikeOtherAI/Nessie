import type { Prisma, PrismaClient } from '@prisma/client'
import { notGuestWhere } from '@nessie/db'
import { isAdminRole, type AuthorizedActionContext } from '@nessie/schemas'
import { consumeActorHumanAuthority } from '@nessie/runtime'

type Client = PrismaClient | Prisma.TransactionClient

/** Live membership governs sharing, including every command and presence read. */
export const resolveExecutorSharedAccess = async (
  prisma: Client, executorId: string, userId: string, projectId?: string | null,
  actorContext?: AuthorizedActionContext,
): Promise<{ use: boolean; admin: boolean }> => {
  const sharing = await prisma.executorTeamAccess.findUnique({
    where: { executorId },
    include: {
      team: { select: { id: true, externalOrgId: true, externalTeamId: true,
        guestSetups: { where: { userId }, select: { userId: true }, take: 1 } } },
      executor: { select: { projectAccess: { select: {
        projectId: true, project: { select: { members: { where: { userId }, select: { userId: true } } } },
      } } } },
    },
  })
  if (!sharing) return { use: false, admin: false }
  let membership: { role: string | null } | null = null
  if (actorContext?.actionContext.uoaIdentity || sharing.team.externalOrgId !== null
    || sharing.team.externalTeamId !== null) {
    const humanId = actorContext?.actor.actorType === 'user'
      ? actorContext.actor.actorId : actorContext?.actionContext.effectiveUserId
    if (!actorContext || humanId !== userId
      || actorContext.tenant.teamId !== sharing.team.id) return { use: false, admin: false }
    const decision = await consumeActorHumanAuthority(prisma, actorContext)
    if (decision.status !== 'allowed' || decision.entitlements.kind !== 'uoa'
      || !decision.entitlements.teamIds.includes(sharing.team.id)) return { use: false, admin: false }
    const role = sharing.team.externalTeamId ? decision.entitlements.teamRoles[sharing.team.externalTeamId] : undefined
    membership = { role: role === 'owner' || role === 'admin' ? role : 'member' }
  } else membership = await prisma.teamMember.findUnique({ where: { teamId_userId: {
    teamId: sharing.team.id, userId,
  } }, select: { role: true } })
  const projects = sharing.executor.projectAccess
  // Shared with everyone means the team's members. A guest has what is shared with their projects.
  const everyone = sharing.everyone && sharing.team.guestSetups.length === 0
  const admin = Boolean(membership && isAdminRole(membership.role) && (sharing.everyone || projects.length > 0))
  return {
    admin,
    use: admin || Boolean(everyone && membership) || projects.some((entry) =>
      entry.project.members.length > 0 && (projectId === undefined || entry.projectId === projectId)),
  }
}

/** A read filter, not a session-team filter: every explicit entitlement remains visible. */
export const executorSharingVisibility = (
  userId: string, canonical?: { teamId: string; canManageTeam: boolean },
): Prisma.ExecutorWhereInput => canonical ? ({
  OR: [
    { teamAccess: { teamId: canonical.teamId, everyone: true, team: { is: notGuestWhere(userId) } } },
    { projectAccess: { some: { project: { members: { some: { userId } } } } } },
    ...(canonical.canManageTeam ? [{ teamAccess: { teamId: canonical.teamId,
      OR: [{ everyone: true }, { executor: { projectAccess: { some: {} } } }] } }] : []),
  ],
}) : ({
  OR: [
    { teamAccess: { everyone: true, team: { is: { members: { some: { userId } }, ...notGuestWhere(userId) } } } },
    { projectAccess: { some: { project: { members: { some: { userId } } } } } },
    { teamAccess: { team: { members: { some: { userId, role: { in: ['owner', 'admin'] } } } },
      OR: [{ everyone: true }, { executor: { projectAccess: { some: {} } } }] } },
  ],
})
