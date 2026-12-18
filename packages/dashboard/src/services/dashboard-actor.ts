import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import { DashboardServiceError } from './dashboard-errors.js'
import type { DashboardActor } from '../access.js'
import { isUoaGuestRole } from '@nessie/schemas'

/** Bound actors come exclusively from the current application's opaque receipt. */
export const resolveDashboardActor = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { organizationId: string; userId: string; agentId?: string;
    sourceActor?: AuthorizedActionContext; teamId?: string | null },
): Promise<DashboardActor | null> => {
  const organization = await prisma.organization.findUnique({
    where: { id: input.organizationId }, select: { externalOrgId: true },
  })
  if (!organization) return null
  const source = input.sourceActor
  const userId = source?.actionContext.effectiveUserId
    ?? (source?.actor.actorType === 'user' ? source.actor.actorId : undefined)
  const teamId = source?.tenant.teamId ?? source?.actionContext.teamId
  if (source && (userId !== input.userId || source.tenant.organizationId !== input.organizationId
    || (input.teamId && teamId !== input.teamId))) return null
  let role: DashboardActor['role']
  let guest = false
  if (organization.externalOrgId !== null) {
    if (!source || !teamId) return null
    const decision = await consumeActorHumanAuthority(prisma, source)
    if (decision.status !== 'allowed' || decision.entitlements.kind !== 'uoa'
      || !decision.entitlements.teamIds.includes(teamId)) return null
    guest = isUoaGuestRole(decision.entitlements.teamRoles[source.actionContext.uoaIdentity?.teamId ?? ''])
    role = guest ? 'member' : decision.entitlements.organizationRole === 'owner' ? 'owner'
      : decision.entitlements.organizationRole === 'admin' ? 'admin' : 'member'
  } else {
    if (input.sourceActor?.actionContext.uoaIdentity) return null
    const principal = await prisma.user.findUnique({ where: { id: input.userId }, select: { uoaSub: true } })
    if (!principal || principal.uoaSub !== null) return null
    const member = await prisma.organizationMember.findFirst({
      where: { organizationId: input.organizationId, userId: input.userId, deactivatedAt: null },
      select: { role: true },
    })
    if (!member || !['owner', 'admin', 'member'].includes(member.role ?? '')) return null
    role = member.role === 'owner' || member.role === 'admin' ? member.role : 'member'
  }
  return { userId: input.userId, organizationId: input.organizationId, role,
    ...(guest ? { guest: true as const } : {}),
    ...(input.agentId ? { agentId: input.agentId } : {}),
    ...(input.sourceActor ? { sourceActor: input.sourceActor } : {}) }
}

export const currentDashboardActor = async (
  prisma: PrismaClient | Prisma.TransactionClient, actor: DashboardActor, teamId?: string | null,
): Promise<DashboardActor> => {
  const current = await resolveDashboardActor(prisma, { ...actor, teamId })
  if (!current) throw new DashboardServiceError(403, 'DASHBOARD_AUTHORITY_UNAVAILABLE', 'Sign in again to use this dashboard.')
  return current
}
