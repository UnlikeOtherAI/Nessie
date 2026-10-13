import { Prisma, type PrismaClient } from '@prisma/client'
import { authenticatedSender, normalizeSender, type ReceiptVerdicts } from '@nessie/agent-mail'

/** The message lock serializes restoration with cleanup and every delayed projection write. */
export const moveMailboxMessage = async (
  prisma: PrismaClient, input: { mailboxId: string; messageId: string; folder: 'spam' | 'inbox' },
): Promise<boolean> => prisma.$transaction(async (tx) => {
  const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT id FROM email_messages WHERE id = ${input.messageId}::uuid
      AND mailbox_id = ${input.mailboxId}::uuid AND direction = 'inbound' AND deleted_at IS NULL FOR UPDATE
  `)
  if (!rows.length) return false
  const message = await tx.emailMessage.findUniqueOrThrow({ where: { id: input.messageId } })
  const sender = normalizeSender(message.fromAddress)
  // Explicit Spam always revokes this sender, even if another restored message trusted them later.
  if (input.folder === 'spam') {
    await tx.emailTrustedSender.deleteMany({ where: { mailboxId: message.mailboxId, address: sender } })
  }
  // Repeating placement never extends expiry or creates another admission.
  if (message.folder === input.folder) return true
  const now = new Date()
  await tx.emailMessage.update({ where: { id: message.id }, data: {
    folder: input.folder, processingVersion: { increment: 1 },
    spamReason: input.folder === 'spam' ? 'user_marked' : null,
    spamPlacedAt: input.folder === 'spam' ? now : null,
    spamExpiresAt: input.folder === 'spam' ? new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000) : null,
  } })
  await tx.emailMessageProcessing.deleteMany({ where: { messageId: message.id } })
  if (input.folder === 'spam') {
    const references = await tx.message.findMany({ where: {
      metadata: { path: ['emailInbound', 'messageId'], equals: message.id },
    }, select: { id: true } })
    const ids = references.map((row) => row.id)
    if (ids.length) {
      await tx.run.updateMany({ where: { triggerMessageId: { in: ids }, status: { in: ['pending', 'running'] } },
        data: { cancelRequestedAt: now } })
      await tx.message.updateMany({ where: { id: { in: ids } }, data: { deletedAt: now } })
    }
  } else {
    // A forged From cannot gain an allowlist entry even when its visible mail is restored.
    const verdicts = (message.authResults ?? {}) as ReceiptVerdicts
    if (authenticatedSender(verdicts)) {
      await tx.emailTrustedSender.upsert({ where: { mailboxId_address: { mailboxId: message.mailboxId, address: sender } },
        create: { mailboxId: message.mailboxId, address: sender }, update: {} })
    }
    // Restore is never an instruction to send: only the index is queued.
    await tx.emailMessageProcessing.create({ data: {
      messageId: message.id, version: message.processingVersion + 1, admissionState: 'skipped',
      admissionDecision: { wake: false, reason: 'restoration_is_not_send_authority' },
    } })
  }
  return true
})
