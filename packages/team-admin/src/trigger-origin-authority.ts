import type { Prisma, PrismaClient } from '@prisma/client'
import { consumeActorHumanAuthority, matchesCapturedHumanAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext, ScheduledTriggerLaunchOrigin } from '@nessie/schemas'

/** Stable bindings plus original admitted custody; membership mirrors never admit a bound trigger. */
export const verifyTriggerLaunchOrigin = async (
  prisma: PrismaClient | Prisma.TransactionClient, origin: ScheduledTriggerLaunchOrigin,
  actor: AuthorizedActionContext | undefined,
): Promise<boolean> => {
  const team = await prisma.team.findFirst({ where: { id: origin.teamId,
    ...(origin.projectId ? { OR: [
      { projects: { some: { id: origin.projectId, organizationId: origin.organizationId, deletedAt: null } } },
      // Older projects have no teamId and are linked by the team's anchor instead.
      { project: { id: origin.projectId, teamId: null, deletedAt: null } },
    ] } : {}),
    project: { organizationId: origin.organizationId } }, select: { externalOrgId: true, externalTeamId: true,
    project: { select: { organization: { select: { externalOrgId: true } } } } } })
  if (!team) return false
  if (team.project.organization.externalOrgId) {
    if (!actor || !matchesCapturedHumanAuthority({ actor: { actorType: 'user', actorId: origin.userId },
      tenant: { organizationId: origin.organizationId, teamId: origin.teamId },
      actionContext: { requestId: 'trigger-origin', uoaIdentity: origin.uoaIdentity } }, actor)) return false
    const decision = await consumeActorHumanAuthority(prisma, actor)
    return decision.status === 'allowed' && decision.entitlements.kind === 'uoa'
      && decision.entitlements.teamIds.includes(origin.teamId)
  }
  if (origin.uoaIdentity || team.externalOrgId || team.externalTeamId) return false
  return await prisma.teamMember.count({ where: { teamId: origin.teamId, userId: origin.userId,
    user: { uoaSub: null } } }) > 0
}
