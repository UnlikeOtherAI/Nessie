import type { Prisma, PrismaClient } from '@prisma/client'
import { AgentAccessUnavailableError, consumeActorHumanAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

type Client = PrismaClient | Prisma.TransactionClient
export type ExecutorOrganizationRole = 'owner' | 'admin' | 'member' | 'viewer'
const organizationRole = (role: string | null): ExecutorOrganizationRole | null =>
  role === 'owner' || role === 'admin' || role === 'member' || role === 'viewer' ? role : null

/** Expiry and outages require fresh original admission, never a permanent refusal. */
export const consumeExecutorHumanAuthority = async (prisma: Client, actor: AuthorizedActionContext) => {
  const decision = await consumeActorHumanAuthority(prisma, actor)
  if (decision.status === 'unavailable' || decision.status === 'expired') throw new AgentAccessUnavailableError()
  return decision
}

/** Product grants complement current identity authority; they never reconstruct it. */
export const executorHumanOrganizationRole = async (
  prisma: Client, organizationId: string, userId: string, actor?: AuthorizedActionContext,
): Promise<ExecutorOrganizationRole | null> => {
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId }, select: { externalOrgId: true },
  })
  if (!organization) return null
  if (organization.externalOrgId) {
    const humanId = actor?.actor.actorType === 'user' ? actor.actor.actorId : actor?.actionContext.effectiveUserId
    if (!actor || humanId !== userId
      || actor.tenant.organizationId !== organizationId || !actor.tenant.teamId) return null
    const decision = await consumeExecutorHumanAuthority(prisma, actor)
    return decision.status === 'allowed' && decision.entitlements.kind === 'uoa'
      ? organizationRole(decision.entitlements.organizationRole) : null
  }
  const [principal, membership] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { uoaSub: true } }),
    prisma.organizationMember.findUnique({ where: { organizationId_userId: { organizationId, userId } },
      select: { deactivatedAt: true, role: true } }),
  ])
  return !actor?.actionContext.uoaIdentity && principal?.uoaSub === null && membership && !membership.deactivatedAt
    ? organizationRole(membership.role) : null
}

export const executorHumanSharingScope = async (prisma: Client, actor: AuthorizedActionContext):
  Promise<{ teamId: string; canManageTeam: boolean } | undefined> => {
  if (!actor.tenant.teamId || !actor.actionContext.uoaIdentity) return undefined
  const decision = await consumeExecutorHumanAuthority(prisma, actor)
  if (decision.status !== 'allowed' || decision.entitlements.kind !== 'uoa'
    || !decision.entitlements.teamIds.includes(actor.tenant.teamId)) return undefined
  const team = await prisma.team.findFirst({ where: { id: actor.tenant.teamId,
    project: { organizationId: actor.tenant.organizationId } }, select: { externalTeamId: true } })
  if (!team?.externalTeamId) return undefined
  const role = decision.entitlements.teamRoles[team.externalTeamId]
  return { teamId: actor.tenant.teamId,
    canManageTeam: decision.entitlements.organizationRole === 'owner' || decision.entitlements.organizationRole === 'admin'
      || role === 'owner' || role === 'admin' }
}
