import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, PolicyAction } from '@nessie/schemas'
import { consumeActorHumanAuthority, prepareSavedActorHumanAuthority } from '@nessie/runtime'
import { isLiveCommsTeamMember } from '@nessie/team-admin'
import { checkPolicy } from '../policy.js'
import { mapUoaMemberRole } from '../uoa-roles.js'
import { draftFailure } from './errors.js'

/** Same canonical policy evaluator; only explicit org/team/principal scopes belong to this resource. */
export const financeDraftPolicyActor = (actor: AuthorizedActionContext): AuthorizedActionContext => ({
  ...actor, tenant: { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId },
  actionContext: { ...actor.actionContext, channelId: undefined, agentId: undefined, toolId: undefined },
})
export const requireFinanceDraftAccess = async (db: PrismaClient | Prisma.TransactionClient,
  actor: AuthorizedActionContext, action: PolicyAction = 'view'): Promise<AuthorizedActionContext> => {
  if (actor.actor.actorType !== 'user' || !actor.tenant.teamId || (actor.actionContext.effectiveUserId
    && actor.actionContext.effectiveUserId !== actor.actor.actorId)) draftFailure(404, 'FINANCE_DRAFT_NOT_FOUND')
  const current = await consumeActorHumanAuthority(db, actor)
  if (current.status === 'expired' || current.status === 'unavailable')
    return draftFailure(503, 'FINANCE_DRAFT_AUTHORITY_UNAVAILABLE')
  if (current.status !== 'allowed') return draftFailure(403, 'FINANCE_DRAFT_AUTHORITY_DENIED')
  const entitlements = current.entitlements
  if (entitlements.organizationId !== actor.tenant.organizationId || entitlements.userId !== actor.actor.actorId
    || (entitlements.kind === 'uoa' && !entitlements.teamIds.includes(actor.tenant.teamId!)))
    draftFailure(403, 'FINANCE_DRAFT_AUTHORITY_DENIED')
  const local = entitlements.kind === 'local' ? await db.organizationMember.findFirst({ where: {
    organizationId: actor.tenant.organizationId, userId: actor.actor.actorId, deactivatedAt: null,
  }, select: { role: true } }) : null
  const role = entitlements.kind === 'uoa' ? mapUoaMemberRole(entitlements.organizationRole) : local?.role
  if (!role) return draftFailure(403, 'FINANCE_DRAFT_AUTHORITY_DENIED')
  const canonical = { ...actor, actor: { ...actor.actor, roles: [role] }, actionContext: { ...actor.actionContext,
    uoaTeamRoles: entitlements.kind === 'uoa' ? { ...entitlements.teamRoles } : undefined } }
  if (!await isLiveCommsTeamMember(db, { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId!,
    userId: actor.actor.actorId, uoaTeamRoles: canonical.actionContext.uoaTeamRoles }))
    draftFailure(404, 'FINANCE_DRAFT_NOT_FOUND')
  const user = await db.user.findUnique({ where: { id: actor.actor.actorId }, select: { superAdmin: true } })
  if (!user?.superAdmin) draftFailure(403, 'FINANCE_DRAFT_PILOT_DENIED')
  for (const needed of new Set<PolicyAction>(['view', action])) {
    const decision = await checkPolicy(db, financeDraftPolicyActor(canonical), 'finance_draft', needed)
    if (!decision.allowed) draftFailure(403, 'FINANCE_DRAFT_POLICY_DENIED')
  }
  return canonical
}
/** Reprepare the same original through its app factory outside locks; never borrow a later login. */
export const withFinanceDraftAuthority = async <T>(db: PrismaClient, source: AuthorizedActionContext,
  action: PolicyAction, work: (actor: AuthorizedActionContext) => Promise<T>): Promise<T> => {
  if (source.actor.actorType !== 'user' || !source.tenant.teamId) draftFailure(404, 'FINANCE_DRAFT_NOT_FOUND')
  const prepared = await prepareSavedActorHumanAuthority(source, source, { fresh: action !== 'view' })
  if (prepared.decision.status === 'unavailable') draftFailure(503, 'FINANCE_DRAFT_AUTHORITY_UNAVAILABLE')
  if (!prepared.actorContext) draftFailure(403, 'FINANCE_DRAFT_AUTHORITY_DENIED')
  const actor = await requireFinanceDraftAccess(db, prepared.actorContext!, action)
  let result: T
  try { result = await work(actor) }
  catch (error) { await requireFinanceDraftAccess(db, actor, action); throw error }
  await requireFinanceDraftAccess(db, actor, action)
  return result
}
