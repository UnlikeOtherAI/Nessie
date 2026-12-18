import type { Prisma, PrismaClient } from '@prisma/client'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import { isUoaGuestRole, type AuthorizedActionContext } from '@nessie/schemas'

type Client = PrismaClient | Prisma.TransactionClient
export type ExecutorOrganizationRole = 'owner' | 'admin' | 'member' | 'viewer'
const organizationRole = (role: string | null): ExecutorOrganizationRole | null =>
  role === 'owner' || role === 'admin' || role === 'member' || role === 'viewer' ? role : null

/** Product grants complement current identity authority; they never reconstruct it. */
export const executorHumanOrganizationRole = async (
  prisma: Client, organizationId: string, userId: string, actor?: AuthorizedActionContext,
  requireFullTeam = false,
): Promise<ExecutorOrganizationRole | null> => {
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId }, select: { externalOrgId: true },
  })
  if (!organization) return null
  if (organization.externalOrgId !== null) {
    if (!organization.externalOrgId || organization.externalOrgId !== organization.externalOrgId.trim()) return null
    const humanId = actor?.actor.actorType === 'user' ? actor.actor.actorId : actor?.actionContext.effectiveUserId
    if (!actor || humanId !== userId
      || actor.tenant.organizationId !== organizationId || !actor.tenant.teamId) return null
    const decision = await consumeActorHumanAuthority(prisma, actor)
    if (decision.status !== 'allowed' || decision.entitlements.kind !== 'uoa') return null
    const guest = isUoaGuestRole(decision.entitlements.teamRoles[actor.actionContext.uoaIdentity?.teamId ?? ''])
    return guest ? (requireFullTeam ? null : 'member') : organizationRole(decision.entitlements.organizationRole)
  }
  const principal = await prisma.user.findUnique({ where: { id: userId }, select: { uoaSub: true } })
  if (actor?.actionContext.uoaIdentity || principal?.uoaSub !== null) return null
  const membership = await prisma.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId, userId } },
    select: { deactivatedAt: true, role: true } })
  return membership && !membership.deactivatedAt
    ? organizationRole(membership.role) : null
}

export const executorHumanSharingScope = async (prisma: Client, actor: AuthorizedActionContext):
  Promise<{ teamId: string; canManageTeam: boolean; guest?: true } | undefined> => {
  if (!actor.tenant.teamId || !actor.actionContext.uoaIdentity) return undefined
  const decision = await consumeActorHumanAuthority(prisma, actor)
  if (decision.status !== 'allowed' || decision.entitlements.kind !== 'uoa'
    || !decision.entitlements.teamIds.includes(actor.tenant.teamId)) return undefined
  const team = await prisma.team.findFirst({ where: { id: actor.tenant.teamId,
    project: { organizationId: actor.tenant.organizationId } }, select: { externalTeamId: true } })
  if (!team?.externalTeamId) return undefined
  const role = decision.entitlements.teamRoles[team.externalTeamId]
  if (isUoaGuestRole(role)) return { teamId: actor.tenant.teamId, canManageTeam: false, guest: true }
  return { teamId: actor.tenant.teamId,
    canManageTeam: decision.entitlements.organizationRole === 'owner' || decision.entitlements.organizationRole === 'admin'
      || role === 'owner' || role === 'admin' }
}
