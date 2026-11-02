import type { Prisma } from '@prisma/client'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'

/** Only stable source references cross a durable grant boundary. No roles, profiles or opaque receipts. */
export const captureHumanAuthorityReference = (actor: AuthorizedActionContext): Prisma.InputJsonObject => {
  const identity = actor.actionContext.uoaIdentity
  return {
    actor: { actorType: actor.actor.actorType, actorId: actor.actor.actorId },
    tenant: { organizationId: actor.tenant.organizationId,
      ...(actor.tenant.teamId ? { teamId: actor.tenant.teamId } : {}) },
    actionContext: { requestId: actor.actionContext.requestId,
      ...(actor.actionContext.authorizerOrigin ? { authorizerOrigin: {
        organizationId: actor.actionContext.authorizerOrigin.organizationId,
        teamId: actor.actionContext.authorizerOrigin.teamId,
        userId: actor.actionContext.authorizerOrigin.userId,
        ...(actor.actionContext.authorizerOrigin.uoaIdentity
          ? { uoaIdentity: { ...actor.actionContext.authorizerOrigin.uoaIdentity } } : {}),
      } } : {}),
      ...(actor.actionContext.effectiveUserId ? { effectiveUserId: actor.actionContext.effectiveUserId } : {}),
      ...(identity ? { uoaIdentity: { subject: identity.subject, organizationId: identity.organizationId,
        teamId: identity.teamId, tokenVersion: identity.tokenVersion,
        ...(identity.assuranceCredentialId ? { assuranceCredentialId: identity.assuranceCredentialId } : {}),
      } } : {}) },
  }
}

const sourceOf = (actor: AuthorizedActionContext) => {
  const userId = actor.actor.actorType === 'user' ? actor.actor.actorId : actor.actionContext.effectiveUserId
  if (!userId || actor.actor.actorType === 'user' && actor.actionContext.effectiveUserId
    && actor.actionContext.effectiveUserId !== userId) return null
  const identity = actor.actionContext.uoaIdentity
  return JSON.stringify([userId, actor.tenant.organizationId, actor.tenant.teamId,
    identity?.subject, identity?.organizationId, identity?.teamId,
    identity?.tokenVersion, identity?.assuranceCredentialId])
}

/** Structural comparison only. A matching capture still needs live human admission. */
export const matchesCapturedHumanAuthority = (captured: unknown, actor?: AuthorizedActionContext): boolean => {
  const parsed = AuthorizedActionContextSchema.safeParse(captured)
  if (!parsed.success || !actor) return false
  const original = sourceOf(parsed.data), current = sourceOf(actor)
  return original !== null && current !== null && original === current
}
