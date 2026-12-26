import type { PrismaClient } from '@prisma/client'
import { isUoaGuestRole, type AuthorizedActionContext } from '@nessie/schemas'
import { AgentAccessUnavailableError, consumeActorHumanAuthority,
  resolveLiveEntitlementDecision, type HumanAuthorityAdmissionDb } from '@nessie/runtime'

export type BrowserTeamMembershipDatabase = HumanAuthorityAdmissionDb & Pick<PrismaClient, 'teamMember'>

/** Original UOA admission is the membership authority; only unbound installs use local membership. */
export const hasBrowserTeamMembership = async (
  prisma: BrowserTeamMembershipDatabase,
  input: { organizationId: string; teamId: string; userId: string; sourceActor?: AuthorizedActionContext },
): Promise<boolean> => {
  const actor = input.sourceActor
  if (actor && (actor.tenant.organizationId !== input.organizationId
    || (actor.tenant.teamId ?? actor.actionContext.teamId) !== input.teamId
    || (actor.actionContext.effectiveUserId
      ?? (actor.actor.actorType === 'user' ? actor.actor.actorId : undefined)) !== input.userId)) return false
  const organization = await prisma.organization.findUnique({ where: { id: input.organizationId },
    select: { externalOrgId: true } })
  if (!organization) return false
  if (!organization.externalOrgId) {
    if (actor?.actionContext.uoaIdentity) return false
    const current = await resolveLiveEntitlementDecision(prisma, input)
    if (current.status !== 'allowed' || current.entitlements.kind !== 'local') return false
    return (await prisma.teamMember.count({ where: { teamId: input.teamId, userId: input.userId,
      team: { project: { organizationId: input.organizationId } } } })) > 0
  }
  if (!actor?.actionContext.uoaIdentity) return false
  const decision = await consumeActorHumanAuthority(prisma, actor)
  if (decision.status === 'expired' || decision.status === 'unavailable') throw new AgentAccessUnavailableError()
  if (decision.status !== 'allowed' || decision.entitlements.kind !== 'uoa') return false
  const externalTeamId = actor.actionContext.uoaIdentity.teamId
  if (isUoaGuestRole(decision.entitlements.teamRoles[externalTeamId])
    || isUoaGuestRole(decision.entitlements.teamRoles[input.teamId])) return false
  return decision.entitlements.organizationId === input.organizationId
    && decision.entitlements.userId === input.userId
    && decision.entitlements.teamIds.includes(input.teamId)
}
