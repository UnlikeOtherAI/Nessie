import { isSelectedTeam } from '@nessie/db'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import { APPROVAL_ACTIONS, isAdminRole, type AuthorizedActionContext } from '@nessie/schemas'
import { readMemberSupervision } from '@nessie/team-admin'
import type { ApprovalRequest, Prisma } from '@prisma/client'
import { deepCrmApproverRefusal } from './deepcrm-readiness.js'

/** The same eligibility predicate serves a person's approval inbox and the decision writer. */
export const approvalDecisionRefusal = async (
  prisma: Prisma.TransactionClient, approval: ApprovalRequest, actorContext: AuthorizedActionContext,
) => {
  // A supervised member cannot decide any approval request, including through
  // paired-agent MCP calls or internal continuation paths.
  const teamId = actorContext.tenant.teamId ?? actorContext.actionContext.teamId
  const userId = actorContext.actor.actorType === 'user'
    ? actorContext.actor.actorId
    : actorContext.actionContext.effectiveUserId
  if (userId && isSelectedTeam(teamId) && typeof prisma.scopedSetting?.findMany === 'function'
    && await readMemberSupervision(prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId,
      userId,
    })) {
    return 'SUPERVISED_MEMBER' as const
  }

  // Requester cannot approve their own request
  if (approval.requesterId === actorContext.actor.actorId) {
    return 'SELF_APPROVAL' as const
  }

  // An exact required approver outranks every other visibility rule. Approval
  // visibility otherwise reaches any member who can read a public channel, so
  // without this a colleague could authorise an email sent in your name.
  if (
    approval.requiredApproverUserId
    && approval.requiredApproverUserId !== actorContext.actor.actorId
  ) {
    return 'APPROVER_REQUIRED' as const
  }

  // DeepCRM decides who may answer each of its elicitations, and the
  // continuation is signed as the presser: a confirmation is the person the
  // run acted for; an approval is a different team admin or owner.
  if (approval.action === APPROVAL_ACTIONS.deepCrmToolContinue) {
    const refusal = deepCrmApproverRefusal(approval, actorContext)
    if (refusal) return refusal
  }

  // Bound roles come from this request's consumed canonical admission. Local
  // installations still require their own live membership and exact local role.
  if (approval.requiredApproverRole) {
    const organization = await prisma.organization.findUnique({ where: { id: actorContext.tenant.organizationId },
      select: { externalOrgId: true } })
    let role: string | null = null
    if (organization?.externalOrgId) {
      const admitted = await consumeActorHumanAuthority(prisma, actorContext)
      if (admitted.status === 'allowed' && admitted.entitlements.kind === 'uoa') {
        role = admitted.entitlements.organizationRole
      }
    } else if (organization) {
      const member = await prisma.organizationMember.findUnique({ where: { organizationId_userId: {
        organizationId: actorContext.tenant.organizationId, userId: actorContext.actor.actorId,
      } }, select: { role: true, deactivatedAt: true, user: { select: { uoaSub: true } } } })
      if (member?.deactivatedAt === null && member.user.uoaSub === null
        && member.role && actorContext.actor.roles?.includes(member.role)) role = member.role
    }
    if (!role || !(isAdminRole(approval.requiredApproverRole)
      ? isAdminRole(role) : role === approval.requiredApproverRole)) {
      return 'ROLE_REQUIRED' as const
    }
  }

  return null
}
