import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import { consumeTeamMembershipSnapshot, type PreparedTeamMembershipSnapshot } from './team-membership-snapshot.js'

export type AgentOwnerSource = {
  sourceActor?: AuthorizedActionContext
  teamId?: string
  ownerMembershipSnapshot?: PreparedTeamMembershipSnapshot
}

/** Storage references never prove membership. Consume original current authority under the caller's transaction. */
export const isActiveAgentOwner = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  organizationId: string, ownerUserId: string, source: AgentOwnerSource = {},
): Promise<boolean> => {
  const [organization, owner] = await Promise.all([
    prisma.organization.findUnique({ where: { id: organizationId }, select: { externalOrgId: true } }),
    prisma.user.findUnique({ where: { id: ownerUserId }, select: { uoaSub: true } }),
  ])
  if (!organization || !owner) return false
  if (!organization.externalOrgId) {
    return owner.uoaSub === null && await prisma.organizationMember.count({
      where: { organizationId, userId: ownerUserId, deactivatedAt: null, role: { not: null } },
    }) === 1
  }
  const actor = source.sourceActor
  const teamId = actor?.tenant.teamId ?? actor?.actionContext.teamId
  if (!owner.uoaSub || !actor || !source.teamId || teamId !== source.teamId
    || actor.tenant.organizationId !== organizationId) return false
  const current = await consumeActorHumanAuthority(prisma, actor)
  if (current.status !== 'allowed' || current.entitlements.kind !== 'uoa'
    || !current.entitlements.teamIds.includes(teamId)) return false
  const actingHuman = actor.actionContext.effectiveUserId
    ?? (actor.actor.actorType === 'user' ? actor.actor.actorId : undefined)
  if (ownerUserId === actingHuman) return current.entitlements.userId === ownerUserId
  if (!source.ownerMembershipSnapshot) return false
  const members = await consumeTeamMembershipSnapshot(prisma, source.ownerMembershipSnapshot,
    { organizationId, teamId })
  return members.some(member => member.userId === ownerUserId)
}
