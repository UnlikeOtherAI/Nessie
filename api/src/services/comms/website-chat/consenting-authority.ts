import type { Prisma } from '@prisma/client'
import { consumeActorHumanAuthority, type HumanAuthorityAdmissionDb } from '@nessie/runtime'
import { UoaSessionIdentitySchema, type AuthorizedActionContext } from '@nessie/schemas'
import { WebsiteChatError } from './errors.js'

/** Only the exact current consenting human can authorize this durable grant. */
export const captureWebsiteHumanAuthority = async (
  tx: Prisma.TransactionClient,
  input: { organizationId: string; teamId: string; actorUserId: string; actorContext?: AuthorizedActionContext },
) => {
  const organization = await tx.organization.findUnique({ where: { id: input.organizationId },
    select: { externalOrgId: true } })
  const actor = input.actorContext
  if (!organization?.externalOrgId) return null
  const userId = actor?.actionContext.effectiveUserId
    ?? (actor?.actor.actorType === 'user' ? actor.actor.actorId : undefined)
  if (!actor || userId !== input.actorUserId || actor.tenant.organizationId !== input.organizationId
    || (actor.tenant.teamId ?? actor.actionContext.teamId) !== input.teamId) {
    throw new WebsiteChatError(403, 'WEBSITE_CHAT_AUTHORIZATION', 'Sign in and authorize this website chat again.')
  }
  const decision = await consumeActorHumanAuthority(tx as HumanAuthorityAdmissionDb, actor)
  if (decision.status !== 'allowed' || decision.entitlements.kind !== 'uoa') {
    throw new WebsiteChatError(decision.status === 'unavailable' ? 503 : 403,
      'WEBSITE_CHAT_AUTHORIZATION', 'Sign in and authorize this website chat again.')
  }
  return UoaSessionIdentitySchema.parse(actor.actionContext.uoaIdentity)
}
