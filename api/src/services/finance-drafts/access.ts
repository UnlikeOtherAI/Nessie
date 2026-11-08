import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, PolicyAction } from '@nessie/schemas'
import { checkPolicy } from '../policy.js'
import { visibleCommsTeamIds } from '../comms/access.js'

import { draftFailure } from './errors.js'

/** Same canonical policy evaluator; only explicit org/team/principal scopes belong to this resource. */
export const financeDraftPolicyActor = (actor: AuthorizedActionContext): AuthorizedActionContext => ({
  ...actor, tenant: { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId },
  actionContext: { ...actor.actionContext, channelId: undefined, agentId: undefined, toolId: undefined },
})
export const requireFinanceDraftAccess = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  action: PolicyAction = 'view') => {
  if (actor.actor.actorType !== 'user' || (actor.actionContext.effectiveUserId
    && actor.actionContext.effectiveUserId !== actor.actor.actorId)
    || !(await visibleCommsTeamIds(prisma, actor)).includes(actor.tenant.teamId ?? ''))
    draftFailure(404, 'FINANCE_DRAFT_NOT_FOUND')
  // Same live pilot condition as requireSuperAdmin; services cannot bypass it through another entry point.
  const user = await prisma.user.findUnique({ where: { id: actor.actor.actorId }, select: { superAdmin: true } })
  if (!user?.superAdmin) draftFailure(403, 'FINANCE_DRAFT_PILOT_DENIED')
  const scoped = financeDraftPolicyActor(actor)
  for (const needed of new Set<PolicyAction>(['view', action])) {
    const decision = await checkPolicy(prisma, scoped, 'finance_draft', needed)
    if (!decision.allowed) draftFailure(403, 'FINANCE_DRAFT_POLICY_DENIED')
  }
  return { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! }
}
