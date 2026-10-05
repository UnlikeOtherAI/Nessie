import { Prisma, type PrismaClient } from '@prisma/client'
import type {
  AuthorizedActionContext,
  BillingAttentionKind,
  UoaBillingFundingRequestResult,
} from '@nessie/schemas'
import { BillingAttentionKindSchema } from '@nessie/schemas'
import type {
  BillingCreditAttentionV1,
  BillingCreditFundingRequestV1,
} from '@unlikeotherai/billing-statement-protocol'

const eventKeyForAttention = (teamId: string, sourceEventKey: string): string =>
  `billing-attention:${teamId}:${sourceEventKey}`

const attentionScope = (actorContext: AuthorizedActionContext) => {
  const organizationId = actorContext.tenant.organizationId
  const userId = actorContext.actor.actorId
  const teamId = actorContext.tenant.teamId ?? actorContext.actionContext.teamId
  if (actorContext.actor.actorType !== 'user' || !organizationId || !teamId) return null
  return { organizationId, teamId, userId }
}

/** Reserve a database-ordered ticket before the credits projection is fetched. */
export const reserveUoaBillingAttentionGeneration = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
): Promise<bigint | undefined> => {
  const scope = attentionScope(actorContext)
  if (!scope) return undefined
  const row = await prisma.billingAttentionReconciliation.upsert({
    where: { organizationId_teamId_userId: scope },
    create: scope,
    update: { generation: { increment: 1n } },
    select: { generation: true },
  })
  return row.generation
}

/**
 * Materialize only the current caller's verified UOA attention on a credits
 * read. An omitted field is an older/partial source statement; an empty list is
 * the explicit source statement that all of these notices have resolved.
 */
export const reconcileUoaBillingAttentionAlerts = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  attention: readonly BillingCreditAttentionV1[] | undefined,
  generation: bigint | undefined,
): Promise<void> => {
  if (attention === undefined || generation === undefined) return
  const scope = attentionScope(actorContext)
  if (!scope) return
  const { organizationId, userId, teamId } = scope

  const current = new Map(attention.map((item) => [item.event_key, item.kind]))
  const eventKeys = [...current.keys()].map((key) => eventKeyForAttention(teamId, key))
  await prisma.$transaction(async (transaction) => {
    // This conditional update is also the cross-instance fence. It takes a row
    // lock held only for this short write transaction, never for the UOA call.
    // A newer read has already incremented the generation before its fetch.
    const ownsGeneration = await transaction.billingAttentionReconciliation.updateMany({
      where: { ...scope, generation },
      data: { updatedAt: new Date() },
    })
    if (ownsGeneration.count !== 1) return

    for (const [sourceEventKey, kind] of current) {
      const eventKey = eventKeyForAttention(teamId, sourceEventKey)
      const metadata: Prisma.InputJsonObject = { kind }
      await transaction.userAlert.upsert({
        where: { userId_eventKey: { userId, eventKey } },
        create: {
          actorAgentId: null,
          actorUserId: null,
          billingTeamId: teamId,
          eventKey,
          kind: 'billing_attention',
          metadata,
          organizationId,
          userId,
        },
        // Deliberately omit readAt: a source refresh must not unread a notice
        // the recipient has already seen.
        update: { billingTeamId: teamId, kind: 'billing_attention', metadata, organizationId },
      })
    }
    await transaction.userAlert.deleteMany({
      where: {
        billingTeamId: teamId,
        kind: 'billing_attention',
        organizationId,
        userId,
        ...(eventKeys.length ? { eventKey: { notIn: eventKeys } } : {}),
      },
    })
  })
}

/**
 * Deliver only to subjects UOA named and a linked, live member can open in this
 * exact team. Local organisation roles are intentionally never consulted.
 */
export const recordUoaBillingFundingRequest = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  request: BillingCreditFundingRequestV1,
): Promise<UoaBillingFundingRequestResult> => {
  const organizationId = actorContext.tenant.organizationId
  const teamId = actorContext.tenant.teamId ?? actorContext.actionContext.teamId
  if (
    actorContext.actor.actorType !== 'user'
    || !organizationId
    || !teamId
    || request.recipient_user_ids.length === 0
  ) return { delivered: false }

  const recipients = await prisma.productAccountLink.findMany({
    where: {
      organizationId,
      productSlug: 'nessie',
      status: 'linked',
      uoaSub: { in: request.recipient_user_ids },
      user: {
        is: {
          organizationMembers: { some: { deactivatedAt: null, organizationId } },
          teamMembers: { some: { teamId } },
        },
      },
    },
    select: { userId: true },
  })
  const recipientUserIds = [...new Set(recipients.map((recipient) => recipient.userId))]
  if (recipientUserIds.length === 0) return { delivered: false }

  const eventKey = `billing-funding-request:${teamId}:${request.request_id}`
  await prisma.$transaction(async (transaction) => {
    for (const recipientUserId of recipientUserIds) {
      await transaction.userAlert.upsert({
        where: { userId_eventKey: { userId: recipientUserId, eventKey } },
        create: {
          actorAgentId: null,
          actorUserId: null,
          billingTeamId: teamId,
          eventKey,
          kind: 'billing_funding_request',
          metadata: Prisma.DbNull,
          organizationId,
          userId: recipientUserId,
        },
        update: {
          billingTeamId: teamId,
          kind: 'billing_funding_request',
          organizationId,
        },
      })
    }
  })
  return { delivered: true }
}

export const billingAttentionKind = (value: unknown): BillingAttentionKind | null =>
  BillingAttentionKindSchema.safeParse(value).data ?? null
