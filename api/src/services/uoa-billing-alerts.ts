import { Prisma, type PrismaClient } from '@prisma/client'
import { SYSTEM_CURSOR_NAMESPACE } from '@nessie/db'
import { createHash } from 'node:crypto'
import type {
  AuthorizedActionContext,
  BillingAttentionKind,
  UoaBillingFundingRequestResult,
} from '@nessie/schemas'
import { BillingAttentionKindSchema } from '@nessie/schemas'
import type {
  BillingCreditAttentionV1,
  BillingCreditFundingRequestV1,
  BillingOrganisationFinancialScopeV1,
} from '@unlikeotherai/billing-statement-protocol'

const eventKeyForAttention = (organizationId: string, scopeKey: string, sourceEventKey: string): string =>
  `billing-org-attention:${organizationId}:${scopeKey}:${sourceEventKey}`

/** Captured policy provenance for a notice, never a local billing policy or money token. */
export const billingAttentionScopeKey = (scope: BillingOrganisationFinancialScopeV1): string =>
  createHash('sha256').update(JSON.stringify([
    scope.organisation_id, scope.kind, scope.mode, scope.epoch, scope.revision,
  ])).digest('hex')

const attentionScope = (actorContext: AuthorizedActionContext) => {
  const organizationId = actorContext.tenant.organizationId
  const userId = actorContext.actor.actorId
  if (actorContext.actor.actorType !== 'user' || !organizationId) return null
  return { organizationId, userId }
}

/** Reserve a database-ordered ticket before the organisation overview is fetched. */
export const reserveUoaBillingAttentionGeneration = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
): Promise<bigint | undefined> => {
  const scope = attentionScope(actorContext)
  if (!scope) return undefined
  const scopeKey = `${scope.organizationId}:${scope.userId}`
  const row = await prisma.systemCursor.upsert({
    where: {
      namespace_scopeKey: {
        namespace: SYSTEM_CURSOR_NAMESPACE.BILLING_ORG_ATTENTION_RECONCILIATION,
        scopeKey,
      },
    },
    create: {
      namespace: SYSTEM_CURSOR_NAMESPACE.BILLING_ORG_ATTENTION_RECONCILIATION,
      scopeKey,
      groupKey: scope.organizationId,
      valueBigInt: 0n,
    },
    update: { valueBigInt: { increment: 1n } },
    select: { valueBigInt: true },
  })
  return row.valueBigInt ?? 0n
}

/**
 * Materialize only the current caller's verified UOA organisation attention.
 * An omitted section is an older/partial source statement; a confirmed empty
 * list explicitly resolves these notices for this exact financial scope.
 */
export const reconcileUoaBillingAttentionAlerts = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  attention: readonly BillingCreditAttentionV1[] | undefined,
  generation: bigint | undefined,
  financialScope: BillingOrganisationFinancialScopeV1,
): Promise<void> => {
  if (attention === undefined || generation === undefined) return
  if (financialScope.organisation_id !== actorContext.actionContext.uoaIdentity?.organizationId) return
  const scope = attentionScope(actorContext)
  if (!scope) return
  const { organizationId, userId } = scope
  const scopeKey = billingAttentionScopeKey(financialScope)

  const current = new Map(attention.map((item) => [item.event_key, item.kind]))
  const eventKeys = [...current.keys()].map((key) => eventKeyForAttention(organizationId, scopeKey, key))
  await prisma.$transaction(async (transaction) => {
    // This conditional update is also the cross-instance fence. It takes a row
    // lock held only for this short write transaction, never for the UOA call.
    // A newer read has already incremented the generation before its fetch.
    const ownsGeneration = await transaction.systemCursor.updateMany({
      where: {
        namespace: SYSTEM_CURSOR_NAMESPACE.BILLING_ORG_ATTENTION_RECONCILIATION,
        scopeKey: `${organizationId}:${userId}`,
        valueBigInt: generation,
      },
      data: { updatedAt: new Date() },
    })
    if (ownsGeneration.count !== 1) return

    for (const [sourceEventKey, kind] of current) {
      const eventKey = eventKeyForAttention(organizationId, scopeKey, sourceEventKey)
      const metadata: Prisma.InputJsonObject = { kind, financial_scope: 'organisation', scope_key: scopeKey }
      await transaction.userAlert.upsert({
        where: { userId_eventKey: { userId, eventKey } },
        create: {
          actorAgentId: null,
          actorUserId: null,
          billingTeamId: null,
          eventKey,
          kind: 'billing_attention',
          metadata,
          organizationId,
          userId,
        },
        // Deliberately omit readAt: a source refresh must not unread a notice
        // the recipient has already seen.
        update: { billingTeamId: null, kind: 'billing_attention', metadata, organizationId },
      })
    }
    await transaction.userAlert.deleteMany({
      where: {
        kind: 'billing_attention',
        AND: [
          { metadata: { path: ['financial_scope'], equals: 'organisation' } },
          { metadata: { path: ['scope_key'], equals: scopeKey } },
        ],
        organizationId,
        userId,
        ...(eventKeys.length ? { eventKey: { notIn: eventKeys } } : {}),
      },
    })
  })
}

/**
 * Map the current managers named by UOA to product references. Membership and
 * roles are UOA-owned; local links do not decide who manages organisation billing.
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
    },
    select: { userId: true },
  })
  const recipientUserIds = [...new Set(recipients.map((recipient) => recipient.userId))]
  if (recipientUserIds.length === 0) return { delivered: false }

  const eventKey = `billing-funding-request:${organizationId}:${request.request_id}`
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
