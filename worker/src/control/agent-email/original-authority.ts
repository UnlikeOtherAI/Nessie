import type { Prisma, PrismaClient } from '@prisma/client'
import { consumeActorHumanAuthority, matchesCapturedHumanAuthority, prepareActorHumanAuthority,
  resolveLiveEntitlementDecision, type HumanAuthorityAdmission, type HumanAuthorityDecision,
  type HumanAuthorityScope } from '@nessie/runtime'
import { AuthorizedActionContextSchema, HumanAuthorizationOriginSchema, type AuthorizedActionContext } from '@nessie/schemas'

const proofBinding = Symbol('nessie.email-original-authority')
type Binding = { scope: string; actor: AuthorizedActionContext | null }
export type PreparedMailboxAuthority = { readonly [proofBinding]: Binding }
export type MailboxAuthorityDeps = { humanAuthorityAdmission?: HumanAuthorityAdmission;
  actorContext?: AuthorizedActionContext }
const keyOf = (scope: HumanAuthorityScope) => JSON.stringify([scope.organizationId, scope.teamId, scope.userId,
  scope.uoaIdentity?.subject, scope.uoaIdentity?.organizationId, scope.uoaIdentity?.teamId,
  scope.uoaIdentity?.tokenVersion, scope.uoaIdentity?.assuranceCredentialId])
const denied = { status: 'denied' as const, interactionRequired: true }

/** Background work prepares its saved source; an admitted live caller reuses its private actor receipt. */
export const prepareMailboxAuthority = async (
  prisma: PrismaClient, scope: HumanAuthorityScope, deps: MailboxAuthorityDeps = {},
): Promise<{ status: 'allowed'; proof: PreparedMailboxAuthority } | { status: 'denied' | 'unavailable' }> => {
  const organization = await prisma.organization.findUnique({ where: { id: scope.organizationId },
    select: { externalOrgId: true } })
  if (!organization) return denied
  const expected = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: scope.userId },
    tenant: { organizationId: scope.organizationId, teamId: scope.teamId }, actionContext: {
      requestId: 'email-original-authority', ...(scope.uoaIdentity ? { uoaIdentity: scope.uoaIdentity } : {}),
    } })
  let actor: AuthorizedActionContext | null = null
  if (deps.actorContext) {
    if (!matchesCapturedHumanAuthority(expected, deps.actorContext)) return denied
    actor = organization.externalOrgId ? deps.actorContext : null
  } else if (deps.humanAuthorityAdmission) {
    const prepared = await prepareActorHumanAuthority(deps.humanAuthorityAdmission, expected)
    if (prepared.decision.status !== 'allowed') return prepared.decision
    if (!prepared.actorContext) return denied
    actor = prepared.actorContext
  } else if (organization.externalOrgId) {
    return scope.uoaIdentity?.assuranceCredentialId ? { status: 'unavailable' } : denied
  } else if (scope.uoaIdentity) return denied
  return { status: 'allowed', proof: Object.freeze({ [proofBinding]: Object.freeze({ scope: keyOf(scope), actor }) }) }
}

/** Same transaction custody and absolute receipt deadline; this never starts HTTP under locks. */
export const consumeMailboxAuthority = async (
  prisma: PrismaClient | Prisma.TransactionClient, proof: PreparedMailboxAuthority | null | undefined,
  scope: HumanAuthorityScope,
): Promise<HumanAuthorityDecision | { status: 'expired' }> => {
  const binding = proof?.[proofBinding]
  if (!binding || binding.scope !== keyOf(scope)) return denied
  if (binding.actor) return consumeActorHumanAuthority(prisma, binding.actor)
  const organization = await prisma.organization.findUnique({ where: { id: scope.organizationId },
    select: { externalOrgId: true } })
  if (!organization || organization.externalOrgId || scope.uoaIdentity) return denied
  const local = await resolveLiveEntitlementDecision(prisma, scope)
  return local.status === 'allowed' ? { ...local, recheckBy: null }
    : local.status === 'unavailable' ? local : denied
}

/** Only server-owned admitted actor metadata enters the immutable reviewed send. */
export const captureMailboxAuthorizerOrigin = (
  actor: AuthorizedActionContext, scope: { organizationId: string; teamId: string | null; userId: string },
) => {
  const userId = actor.actor.actorType === 'user' ? actor.actor.actorId : actor.actionContext.effectiveUserId
  if (!scope.teamId || userId !== scope.userId || actor.tenant.organizationId !== scope.organizationId
    || (actor.tenant.teamId ?? actor.actionContext.teamId) !== scope.teamId) {
    throw new Error('The reviewed email must retain its original exact-team authorizer.')
  }
  return HumanAuthorizationOriginSchema.parse({ ...scope,
    ...(actor.actionContext.uoaIdentity ? { uoaIdentity: actor.actionContext.uoaIdentity } : {}) })
}
