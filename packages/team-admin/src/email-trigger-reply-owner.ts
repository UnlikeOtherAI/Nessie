import { createHash } from 'node:crypto'
import { OPERATION_RECEIPT_GLOBAL_SCOPE_ID, OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import type { Prisma, PrismaClient } from '@prisma/client'
import { EmailTriggerReplyError } from './email-trigger-reply-authority.js'
import type { prepareEmailTriggerReplyDispatch } from './email-trigger-reply-dispatch-authority.js'

type Permission = Awaited<ReturnType<typeof prepareEmailTriggerReplyDispatch>>

/** Stop the old trigger before another approved trigger can own the thread. */
export const claimEmailTriggerReplyOwner = async (
  prisma: PrismaClient, permission: Permission, conversationId: string,
) => {
  const { scope, owner, triggerId } = permission
  const key = createHash('sha256').update(JSON.stringify([owner.organizationId, scope.account.kind,
    scope.account.id, scope.accountRevision, conversationId])).digest('hex')
  const receiptKey = {
    scopeKind: OPERATION_RECEIPT_SCOPE.EMAIL_TRIGGER_REPLY_OWNER,
    scopeId: OPERATION_RECEIPT_GLOBAL_SCOPE_ID,
    operationKey: key,
  }
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`
    const previous = await tx.operationReceipt.findUnique({
      where: { scopeKind_scopeId_operationKey: receiptKey },
      select: { inputHash: true },
    })
    if (previous?.inputHash === triggerId) return
    if (previous?.inputHash && await tx.emailTriggerReplyConsent.count({ where: {
      triggerId: previous.inputHash, organizationId: owner.organizationId,
      approvedAt: { not: null }, revokedAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      trigger: { enabled: true, status: 'active' },
    } })) throw new EmailTriggerReplyError()
    await tx.operationReceipt.upsert({
      where: { scopeKind_scopeId_operationKey: receiptKey },
      create: { ...receiptKey, inputHash: triggerId },
      update: { inputHash: triggerId },
    })
  })
  return async (tx: Prisma.TransactionClient) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`
    if (!await tx.operationReceipt.count({
      where: { ...receiptKey, inputHash: triggerId },
    })) throw new EmailTriggerReplyError()
  }
}
