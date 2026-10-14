import type { Prisma, PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import { prepareUoaEntitlementRead, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { EmailTriggerReplyConsentViewSchema, EmailTriggerReplyRequestSchema, EmailTriggerReplyScopeSchema,
  type AuthorizedActionContext } from '@nessie/schemas'
import { expiryForSendGrant, type SendGrantDuration } from './send-authorization.js'
import { EmailTriggerReplyError, EmailTriggerReplyConflict, emailReplyScopeHash, requireEmailReplyOwner,
  resolveEmailReplyScope, type EmailReplyOwner } from './email-trigger-reply-authority.js'
import { isOwnPersonalAssistantChannel } from './personal-assistant-triggers.js'

type ConsentCommand = { kind: 'request'; input: unknown }
  | { kind: 'approve'; consentId: string; duration: SendGrantDuration }
  | { kind: 'revoke'; consentId: string }

const audit = async (tx: Prisma.TransactionClient, owner: EmailReplyOwner, actor: AuthorizedActionContext,
  triggerId: string, resourceId: string, action: string) => writeAuditEntryInTransaction(tx, {
  organizationId: owner.organizationId, teamId: owner.teamId, actorId: owner.userId, actorType: 'user',
  action, resourceType: 'email_trigger_reply_consent', resourceId, outcome: 'success',
  requestId: actor.actionContext.requestId, metadata: { triggerId },
})

/** One owner-private UI/tool service. Tool callers may request or revoke, but never call owner approval. */
export const emailTriggerReplyConsent = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, triggerId: string,
  command?: ConsentCommand, deps?: ResolveLiveEntitlementsDeps,
) => {
  if (command?.kind === 'approve' && (actor.actor.actorType !== 'user'
    || actor.actionContext.agentCredentialId || actor.actionContext.agentId)) throw new EmailTriggerReplyError()
  const owner = await requireEmailReplyOwner(prisma, actor, deps)
  const where = { organizationId: owner.organizationId, teamId: owner.teamId, ownerUserId: owner.userId, triggerId }
  if (!command) {
    // Reads are owner scoped even before the first request exists.
    const own = await prisma.agentTrigger.findFirst({ where: { id: triggerId,
      agent: { organizationId: owner.organizationId, agentKind: 'personal_assistant', deletedAt: null },
      config: { path: ['createdByUserId'], equals: owner.userId },
      targetChannel: { organizationId: owner.organizationId },
    }, select: { targetChannelId: true } })
    if (!own?.targetChannelId) throw new EmailTriggerReplyError()
    if (!await isOwnPersonalAssistantChannel(prisma, { ...owner, channelId: own.targetChannelId })) {
      throw new EmailTriggerReplyError()
    }
  }
  if (command) {
    const request = command.kind === 'request' ? EmailTriggerReplyRequestSchema.parse(command.input) : null
    const existing = command.kind !== 'request' ? await prisma.emailTriggerReplyConsent.findFirst({ where: {
      ...where, id: command.consentId,
    } }) : null
    if (command.kind !== 'request' && !existing) throw new EmailTriggerReplyError()
    const prior = existing ? EmailTriggerReplyScopeSchema.parse(existing.scope) : null
    const resolved = command.kind === 'revoke' ? { scope: prior! } : await resolveEmailReplyScope(prisma, owner, triggerId, request ?? {
      senderAccount: prior!.senderAccount, ...(prior!.projectId ? { projectId: prior!.projectId } : {}),
    })
    const principal = { organizationId: owner.organizationId, userId: owner.userId,
      uoaIdentity: actor.actionContext.uoaIdentity }
    // Canonical one-second prepared read: no UOA HTTP request while database locks are held.
    const preparedUoaRead = await prepareUoaEntitlementRead(prisma, principal, deps)
    await prisma.$transaction(async tx => {
      if (resolved.scope.account.kind === 'mailbox') {
        await tx.$queryRaw`SELECT id FROM mailbox_connections WHERE id = ${resolved.scope.account.id}::uuid FOR UPDATE`
      } else await tx.$queryRaw`SELECT id FROM comms_connections WHERE id = ${resolved.scope.account.id}::uuid FOR UPDATE`
      await tx.$queryRaw`SELECT id FROM agent_triggers WHERE id = ${triggerId}::uuid FOR UPDATE`
      const currentOwner = await requireEmailReplyOwner(tx as unknown as PrismaClient, actor, { ...deps, preparedUoaRead })
      // Stopping one's own consent remains possible after a source or trigger was retargeted.
      if (command.kind === 'revoke') {
        const row = await tx.emailTriggerReplyConsent.findFirst({ where: { ...where, id: command.consentId } })
        if (!row || row.revokedAt) return
        await tx.emailTriggerReplyConsent.update({ where: { id: row.id }, data: { revokedAt: new Date() } })
        await audit(tx, owner, actor, triggerId, row.id, 'email.reply.permission.revoked')
        return
      }
      const fresh = await resolveEmailReplyScope(tx as unknown as PrismaClient, currentOwner, triggerId,
        { senderAccount: resolved.scope.senderAccount,
          ...(resolved.scope.projectId ? { projectId: resolved.scope.projectId } : {}) })
      if (emailReplyScopeHash(fresh.scope) !== emailReplyScopeHash(resolved.scope)) throw new EmailTriggerReplyError()
      if (command.kind === 'request') {
        const pending = await tx.emailTriggerReplyConsent.findFirst({ where: {
          ...where, scopeHash: emailReplyScopeHash(fresh.scope), approvedAt: null, revokedAt: null,
        } })
        if (pending) return
        const row = await tx.emailTriggerReplyConsent.create({ data: {
          ...where, scope: fresh.scope as unknown as Prisma.InputJsonValue, scopeHash: emailReplyScopeHash(fresh.scope),
        } })
        await audit(tx, owner, actor, triggerId, row.id, 'email.reply.permission.requested')
        return
      }
      const row = await tx.emailTriggerReplyConsent.findFirst({ where: { ...where, id: command.consentId } })
      if (!row || row.revokedAt) throw new EmailTriggerReplyError()
      if (row.scopeHash !== emailReplyScopeHash(fresh.scope)) throw new EmailTriggerReplyError()
      const now = new Date()
      const duplicate = await tx.emailTriggerReplyConsent.findFirst({ where: {
        organizationId: owner.organizationId, ownerUserId: owner.userId, triggerId: { not: triggerId },
        approvedAt: { not: null }, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        AND: [{ scope: { path: ['account', 'id'], equals: fresh.scope.account.id } },
          { scope: { path: ['senderAddress'], equals: fresh.scope.senderAddress } }],
      }, select: { triggerId: true } })
      if (duplicate) throw new EmailTriggerReplyConflict(duplicate.triggerId)
      await tx.emailTriggerReplyConsent.updateMany({ where: {
        ...where, approvedAt: { not: null }, revokedAt: null, id: { not: row.id },
      }, data: { revokedAt: now } })
      await tx.emailTriggerReplyConsent.update({ where: { id: row.id }, data: {
        approvedAt: now, expiresAt: expiryForSendGrant(command.duration, now),
      } })
      await audit(tx, owner, actor, triggerId, row.id, 'email.reply.permission.approved')
    })
  }
  const rows = await prisma.emailTriggerReplyConsent.findMany({ where, orderBy: { createdAt: 'desc' }, take: 20 })
  const requests = []
  for (const row of rows) {
    const stored = EmailTriggerReplyScopeSchema.parse(row.scope)
    let names: Awaited<ReturnType<typeof resolveEmailReplyScope>> | null = null
    try {
      names = await resolveEmailReplyScope(prisma, owner, triggerId, {
        senderAccount: stored.senderAccount, ...(stored.projectId ? { projectId: stored.projectId } : {}),
      })
    } catch (error) { if (!(error instanceof EmailTriggerReplyError)) throw error }
    const { launchOrigin: _identity, accountRevision: _accountRevision, senderRevision: _senderRevision,
      watchDefinitionHash: _watchDefinitionHash,
      ...publicScope } = stored
    requests.push({ id: row.id, triggerId, scope: publicScope, accountName: names?.accountName ?? stored.accountAddress,
      senderName: names?.senderName ?? stored.senderAddress, projectName: names?.projectName ?? null,
      expiresAt: row.expiresAt?.toISOString() ?? null,
      state: row.revokedAt ? 'revoked' : row.expiresAt && row.expiresAt <= new Date() ? 'expired'
        : !names || emailReplyScopeHash(names.scope) !== row.scopeHash ? 'unavailable'
          : row.approvedAt ? 'active' : 'pending' })
  }
  return EmailTriggerReplyConsentViewSchema.parse({ requests, canApprove: true })
}
