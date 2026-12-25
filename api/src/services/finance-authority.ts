import { canUseTeamSection } from '@nessie/db'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { consumeActorHumanAuthority, prepareSavedActorHumanAuthority } from '@nessie/runtime'
import { isLiveCommsTeamMember } from '@nessie/team-admin'
import { mapUoaMemberRole } from './uoa-roles.js'
import { pairedFinanceCredentialId, pairedFinanceScopes } from './finance-paired-access.js'

export type FinanceAuthorityFailure = 'not_found' | 'unavailable' | 'denied'
export type FinanceAuthorityReject = (failure: FinanceAuthorityFailure) => never

/** Finance resources use only explicit org/team/principal policy scopes. Spreads retain the original carrier. */
export const financePolicyActor = (actor: AuthorizedActionContext): AuthorizedActionContext => ({
  ...actor, tenant: { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId },
  actionContext: { ...actor.actionContext, channelId: undefined, agentId: undefined, toolId: undefined },
})
const requireHumanScope = (actor: AuthorizedActionContext, reject: FinanceAuthorityReject) => {
  if (actor.actor.actorType !== 'user' || !actor.tenant.teamId || (actor.actionContext.effectiveUserId
    && actor.actionContext.effectiveUserId !== actor.actor.actorId)) reject('not_found')
}
/** Prepare only through the carried app factory, before I/O/locks; never reconstruct from public claims. */
export const prepareFinanceHumanAuthority = async (source: AuthorizedActionContext, fresh: boolean,
  reject: FinanceAuthorityReject): Promise<AuthorizedActionContext> => {
  if (source.actor.actorType !== 'user' || !source.tenant.teamId) return reject('not_found')
  const prepared = await prepareSavedActorHumanAuthority(source, source, { fresh })
  if (prepared.decision.status === 'unavailable') return reject('unavailable')
  if (!prepared.actorContext) return reject('denied')
  return prepared.actorContext
}
/** Consume the same original under the owning transaction and again at delivery; no HTTP under locks.
 * Current entitlement supplies roles. Local installs retain active local org AND team membership.
 */
export const requireFinanceHumanAccess = async (db: PrismaClient | Prisma.TransactionClient,
  actor: AuthorizedActionContext, reject: FinanceAuthorityReject): Promise<AuthorizedActionContext> => {
  requireHumanScope(actor, reject)
  const current = await consumeActorHumanAuthority(db, actor)
  if (current.status === 'expired' || current.status === 'unavailable') return reject('unavailable')
  if (current.status !== 'allowed') return reject('denied')
  const entitlements = current.entitlements
  if (entitlements.organizationId !== actor.tenant.organizationId || entitlements.userId !== actor.actor.actorId
    || (entitlements.kind === 'uoa' && !entitlements.teamIds.includes(actor.tenant.teamId!))) return reject('denied')
  const local = entitlements.kind === 'local' ? await db.organizationMember.findFirst({ where: {
    organizationId: actor.tenant.organizationId, userId: actor.actor.actorId, deactivatedAt: null,
  }, select: { role: true } }) : null
  const role = entitlements.kind === 'uoa' ? mapUoaMemberRole(entitlements.organizationRole) : local?.role
  if (!role) return reject('denied')
  const canonical = { ...actor, actor: { ...actor.actor, roles: [role] }, actionContext: { ...actor.actionContext,
    uoaTeamRoles: entitlements.kind === 'uoa' ? { ...entitlements.teamRoles } : undefined } }
  const [liveMember, pairedScopes, sectionAllowed] = await Promise.all([
    isLiveCommsTeamMember(db, { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId!,
      userId: actor.actor.actorId, uoaTeamRoles: canonical.actionContext.uoaTeamRoles }),
    pairedFinanceCredentialId(actor) ? pairedFinanceScopes(db, actor) : Promise.resolve(null),
    canUseTeamSection(db, actor, 'finance'),
  ])
  if (!liveMember) return reject('not_found')
  // A paired program reaches Finance only while its live credential holds a Finance permission the
  // person chose. Which operations each permission admits is decided by the owning admission.
  if (pairedFinanceCredentialId(actor) && !pairedScopes?.length) return reject('denied')
  if (!sectionAllowed) return reject('denied')
  return canonical
}
