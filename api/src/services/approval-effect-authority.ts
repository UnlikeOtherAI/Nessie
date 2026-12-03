import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { consumeActorHumanAuthority, prepareActorHumanAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'

/** A current refusal is distinct from an unavailable authority that can be retried. */
export class ApprovalEffectAuthorityDenied extends Error {}

/** Re-admit the saved resolver, never a later login or copied durable roles. */
export const prepareApprovalEffectActor = async (
  prisma: PrismaClient, original: AuthorizedActionContext, admission?: HumanAuthorityAdmission,
): Promise<AuthorizedActionContext> => {
  const organization = await prisma.organization.findUnique({ where: { id: original.tenant.organizationId },
    select: { externalOrgId: true } })
  if (!organization) throw new Error('Approval organization is unavailable')
  if (!organization.externalOrgId) {
    const member = await prisma.organizationMember.findUnique({ where: { organizationId_userId: {
      organizationId: original.tenant.organizationId, userId: original.actor.actorId,
    } }, select: { role: true, deactivatedAt: true, user: { select: { uoaSub: true } } } })
    if (!member?.role || member.deactivatedAt || member.user.uoaSub !== null || original.actionContext.uoaIdentity) {
      throw new ApprovalEffectAuthorityDenied('Original approval resolver is no longer entitled')
    }
    return { ...original, actor: { ...original.actor, roles: [member.role] } }
  }
  if (!admission) throw new Error('Original approval authority is unavailable')
  const prepared = await prepareActorHumanAuthority(admission, original)
  if (prepared.decision.status === 'denied') throw new ApprovalEffectAuthorityDenied('Original approval resolver is no longer entitled')
  if (prepared.decision.status !== 'allowed' || !prepared.actorContext
    || prepared.decision.entitlements.kind !== 'uoa') throw new Error('Original approval authority is unavailable')
  const decision = await consumeActorHumanAuthority(prisma, prepared.actorContext)
  if (decision.status === 'denied') throw new ApprovalEffectAuthorityDenied('Original approval resolver is no longer entitled')
  if (decision.status !== 'allowed' || decision.entitlements.kind !== 'uoa') {
    throw new Error('Original approval authority is unavailable')
  }
  const current = prepared.actorContext
  return { ...current, actor: { ...current.actor, roles: [decision.entitlements.organizationRole] },
    actionContext: { ...current.actionContext, uoaTeamRoles: { ...decision.entitlements.teamRoles } } }
}
