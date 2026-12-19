import type { Prisma, PrismaClient } from '@prisma/client'
import { isJsonRecord,
  type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { AuthorizedActionContextSchema, EmailTriggerReplyScopeSchema } from '@nessie/schemas'
import { resolveRunTriggerDelivery } from './run-trigger-lineage.js'
import { isOccurrenceThread } from './agent-trigger-route.js'
import { EmailTriggerReplyError, emailReplyScopeHash, requireEmailReplyOwner,
  resolveEmailReplyScope, withEmailReplyOwnerTransaction,
  type EmailReplyOwner } from './email-trigger-reply-authority.js'

export type EmailReplyRun = { runId: string; agentId: string; threadId: string; organizationId: string;
  interactive: boolean }

/** A captured authorizer is checked as a scheduled principal, never promoted to a live requester. */
export const prepareEmailTriggerReplyDispatch = async (
  prisma: PrismaClient, input: EmailReplyRun, deps?: ResolveLiveEntitlementsDeps,
) => {
  if (input.interactive) throw new EmailTriggerReplyError()
  const lineage = await resolveRunTriggerDelivery(prisma, input)
  if (!lineage) throw new EmailTriggerReplyError()
  const run = await prisma.run.findFirst({ where: { id: input.runId, agentId: input.agentId,
    threadId: input.threadId }, select: { principalUserId: true } })
  const consent = await prisma.emailTriggerReplyConsent.findFirst({ where: {
    triggerId: lineage.triggerId, organizationId: input.organizationId,
    approvedAt: { not: null }, revokedAt: null,
    OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
  } })
  // Private PA slots have no presence principal. This watch's captured authorizer and private home establish ownership.
  if (!consent || !run || run.principalUserId !== null && run.principalUserId !== consent.ownerUserId) {
    throw new EmailTriggerReplyError()
  }
  const scope = EmailTriggerReplyScopeSchema.parse(consent.scope)
  if (scope.agentId !== input.agentId) throw new EmailTriggerReplyError()
  const delivery = await prisma.agentTriggerDelivery.findFirst({ where: {
    id: lineage.triggerDeliveryId, triggerId: lineage.triggerId,
    source: { in: ['mailbox.events', 'comms.sync'] }, createdAt: { gte: consent.approvedAt! },
  } })
  const payload = delivery?.payload
  // The consent names the watch's target; the run is in the thread its occurrence was given (D1).
  if (!delivery || !isOccurrenceThread({ trigger: { targetThreadId: scope.targetThreadId }, delivery,
    run: { threadId: input.threadId } })) throw new EmailTriggerReplyError()
  if (!delivery || !isJsonRecord(payload) || payload['eventType'] !== 'comms.email.received'
    || payload['connectionId'] !== scope.account.id
    || payload['emailReplyScopeHash'] !== consent.scopeHash
    || (scope.account.kind === 'mailbox') !== (payload['source'] === 'mailbox')) throw new EmailTriggerReplyError()
  const observedAt = typeof payload['observedAt'] === 'string' ? new Date(payload['observedAt']) : null
  if (!observedAt || !Number.isFinite(observedAt.getTime()) || observedAt < consent.approvedAt!) {
    throw new EmailTriggerReplyError()
  }
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: consent.ownerUserId },
    tenant: { organizationId: consent.organizationId, teamId: consent.teamId }, actionContext: {
      requestId: input.runId, purpose: 'email.trigger.reply', uoaIdentity: scope.launchOrigin.uoaIdentity,
    } })
  const owner = await requireEmailReplyOwner(prisma, actor, deps)
  const fresh = await resolveEmailReplyScope(prisma, owner, lineage.triggerId, {
    senderAccount: scope.senderAccount, ...(scope.projectId ? { projectId: scope.projectId } : {}),
  })
  if (emailReplyScopeHash(fresh.scope) !== consent.scopeHash) throw new EmailTriggerReplyError()
  const trigger = await prisma.agentTrigger.findUnique({ where: { id: lineage.triggerId },
    select: { status: true, enabled: true } })
  if (trigger?.status !== 'active' || !trigger.enabled) throw new EmailTriggerReplyError()

  // Called immediately before the provider write, after credential and message reads.
  // Revocation and transfer writers use these same locks. UOA is read before locking.
  const authorizeDispatch = async <T>(operation: () => Promise<T>,
    assertCurrentSources?: (tx: Prisma.TransactionClient, owner: EmailReplyOwner) => Promise<void>,
  ): Promise<T> => {
    return withEmailReplyOwnerTransaction(prisma, actor, async tx => {
      const accounts = [{ ...scope.account, receiving: true }, { ...scope.senderAccount, receiving: false }]
        .sort((a, b) => `${a.kind}:${a.id}`.localeCompare(`${b.kind}:${b.id}`))
      for (const account of accounts) {
        if (account.kind === 'mailbox' && account.receiving) {
          await tx.$queryRaw`SELECT id FROM mailbox_connections WHERE id = ${account.id}::uuid FOR UPDATE`
        } else if (account.kind === 'mailbox') {
          await tx.$queryRaw`SELECT id FROM mailbox_connections WHERE id = ${account.id}::uuid FOR SHARE`
        } else if (account.receiving) {
          await tx.$queryRaw`SELECT id FROM comms_connections WHERE id = ${account.id}::uuid FOR UPDATE`
        } else await tx.$queryRaw`SELECT id FROM comms_connections WHERE id = ${account.id}::uuid FOR SHARE`
      }
      await tx.$queryRaw`SELECT id FROM agent_triggers WHERE id = ${lineage.triggerId}::uuid FOR UPDATE`
      await tx.$queryRaw`SELECT id FROM email_trigger_reply_consents WHERE id = ${consent.id}::uuid FOR UPDATE`
    }, async (tx, currentOwner) => {
      const current = await tx.emailTriggerReplyConsent.findUnique({ where: { id: consent.id } })
      const active = await tx.agentTrigger.findUnique({ where: { id: lineage.triggerId },
        select: { status: true, enabled: true } })
      if (!current?.approvedAt || current.revokedAt || current.expiresAt && current.expiresAt <= new Date()
        || current.scopeHash !== consent.scopeHash || active?.status !== 'active' || !active.enabled) {
        throw new EmailTriggerReplyError()
      }
      const resolved = await resolveEmailReplyScope(tx as unknown as PrismaClient, currentOwner, lineage.triggerId, {
        senderAccount: scope.senderAccount, ...(scope.projectId ? { projectId: scope.projectId } : {}),
      })
      if (emailReplyScopeHash(resolved.scope) !== consent.scopeHash) throw new EmailTriggerReplyError()
      await assertCurrentSources?.(tx, currentOwner)
      return operation()
    }, deps)
  }
  return { scope, payload, owner, triggerId: lineage.triggerId, authorizeDispatch }
}
