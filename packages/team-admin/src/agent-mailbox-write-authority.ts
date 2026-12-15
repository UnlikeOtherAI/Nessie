import { Prisma, type PrismaClient } from '@prisma/client'
import { consumeActorHumanAuthority, resolveAgentMailboxAuthority, resolveLiveEntitlementDecision, matchesCapturedHumanAuthority } from '@nessie/runtime'
import { MessageEmbedOriginSchema, UoaSessionIdentitySchema, type AuthorizedActionContext } from '@nessie/schemas'

export type MailboxWriteAuthority = { actorContext?: AuthorizedActionContext }

/**
 * Current product access and original custody commit with the mailbox change,
 * without HTTP. Allocating an address needs only read access — every agent a
 * person can use has one, and a new mailbox receives nothing until somebody
 * who manages the agent turns receiving on. Every other change needs manage.
 */
export const assertMailboxWriteAuthority = async (
  tx: Prisma.TransactionClient,
  input: { organizationId: string; teamId: string; agentId: string; principalUserId: string | null;
    createdByUserId?: string; consentOrigin?: unknown },
  deps: MailboxWriteAuthority,
  level: 'read' | 'manage' = 'manage',
): Promise<boolean> => {
  const organization = await tx.organization.findUnique({ where: { id: input.organizationId },
    select: { externalOrgId: true } })
  if (!organization) return false
  const actor = deps.actorContext
  if (!organization.externalOrgId && !actor) return true
  const userId = actor?.actor.actorType === 'user' ? actor.actor.actorId : actor?.actionContext.effectiveUserId
  if (!actor || !userId || actor.tenant.organizationId !== input.organizationId
    || (actor.tenant.teamId ?? actor.actionContext.teamId) !== input.teamId) return false
  if (input.createdByUserId && input.createdByUserId !== userId) return false
  if (input.consentOrigin !== undefined) {
    const origin = MessageEmbedOriginSchema.extend({ uoaIdentity: UoaSessionIdentitySchema.optional() })
      .safeParse(input.consentOrigin)
    if (!origin.success || !matchesCapturedHumanAuthority({ actor: { actorType: 'user', actorId: origin.data.userId },
      tenant: actor.tenant, actionContext: { requestId: 'mailbox-consent', uoaIdentity: origin.data.uoaIdentity } },
    actor)) return false
  }
  const decision = organization.externalOrgId ? await consumeActorHumanAuthority(tx, actor)
    : await resolveLiveEntitlementDecision(tx, { organizationId: input.organizationId,
      userId, uoaIdentity: actor.actionContext.uoaIdentity })
  if (decision.status !== 'allowed') return false
  const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id FROM agents WHERE id = ${input.agentId}::uuid FOR SHARE
  `)
  if (!locked.length) return false
  const authority = await resolveAgentMailboxAuthority(tx as unknown as PrismaClient, { ...input, userId,
    uoaIdentity: actor.actionContext.uoaIdentity }, { liveEntitlements: decision.entitlements })
  return (level === 'read' ? authority.canRead : authority.canManage)
    && authority.principalUserId === input.principalUserId
}
