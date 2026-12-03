import { createHash } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { EmailTriggerReplyError } from './email-trigger-reply-authority.js'
import type { prepareEmailTriggerReplyDispatch } from './email-trigger-reply-dispatch-authority.js'

type Permission = Awaited<ReturnType<typeof prepareEmailTriggerReplyDispatch>>

/** Existing consent is the takeover control: stop the old trigger before another approved trigger can own the thread. */
export const claimEmailTriggerReplyOwner = async (
  prisma: PrismaClient, permission: Permission, conversationId: string,
) => {
  const { scope, owner, triggerId } = permission
  const key = createHash('sha256').update(JSON.stringify([owner.organizationId, scope.account.kind,
    scope.account.id, scope.accountRevision, conversationId])).digest('hex')
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`
    const previous = await tx.emailTriggerReplyOwner.findUnique({ where: { key } })
    if (previous?.triggerId === triggerId) return
    if (previous && await tx.emailTriggerReplyConsent.count({ where: {
      triggerId: previous.triggerId, organizationId: owner.organizationId,
      approvedAt: { not: null }, revokedAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      trigger: { enabled: true, status: 'active' },
    } })) throw new EmailTriggerReplyError()
    await tx.emailTriggerReplyOwner.upsert({ where: { key }, create: { key, triggerId }, update: { triggerId } })
  })
  return async (tx: Prisma.TransactionClient) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`
    if (!await tx.emailTriggerReplyOwner.count({ where: { key, triggerId } })) throw new EmailTriggerReplyError()
  }
}
