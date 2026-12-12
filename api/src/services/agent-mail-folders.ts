import { Prisma, type PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import { normalizeSender, isOversizeEmailStub } from '@nessie/agent-mail'
import { addMailboxSender } from '@nessie/team-admin'

export type MailboxMessageAction = 'spam' | 'block' | 'restore' | 'release'
const HOLD_MS = 7 * 24 * 60 * 60 * 1000
/** The folder each action may start from; anything else is shaped like an absent message. */
const FROM: Record<MailboxMessageAction, readonly string[]> = {
  spam: ['inbox', 'quarantine'], block: ['inbox', 'quarantine', 'spam'], restore: ['spam'], release: ['quarantine'],
}

/**
 * A manager's decision about one received message. The message lock
 * serializes it with retention cleanup and every delayed processing write.
 *
 * - **Spam / Block** hold it for seven days and stop any run it started; Spam
 *   withdraws the sender's allowance, Block also refuses their future mail.
 * - **Restore** (from Spam) allows the sender and sends the message back
 *   through Jev's screen, because nothing screened it on the way in.
 * - **Release** (from Quarantine) is a person overruling Jev for this one
 *   message: it is indexed and offered to the agent under its instructions.
 *
 * None of them is an instruction to send: every agent email still waits for a
 * person's Send.
 */
export const applyMailboxMessageAction = async (
  prisma: PrismaClient, input: { mailboxId: string; messageId: string; action: MailboxMessageAction },
): Promise<string | null> => prisma.$transaction(async (tx) => {
  const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT id FROM email_messages WHERE id = ${input.messageId}::uuid
      AND mailbox_id = ${input.mailboxId}::uuid AND direction = 'inbound' AND deleted_at IS NULL FOR UPDATE
  `)
  if (!rows.length) return null
  const message = await tx.emailMessage.findUniqueOrThrow({ where: { id: input.messageId } })
  if (!FROM[input.action].includes(message.folder)) return null
  const sender = normalizeSender(message.fromAddress)
  const now = new Date()
  if (input.action === 'spam' || input.action === 'block') {
    await tx.operationReceipt.deleteMany({
      where: {
        scopeKind: OPERATION_RECEIPT_SCOPE.EMAIL_SENDER_RULE,
        scopeId: message.mailboxId,
        operationKey: sender,
        status: 'trusted',
      },
    })
    if (input.action === 'block') await addMailboxSender(tx, { mailboxId: message.mailboxId, list: 'blocked', rule: sender })
    if (message.folder !== 'spam') {
      await tx.emailMessage.update({ where: { id: message.id }, data: {
        folder: 'spam', processingVersion: { increment: 1 },
        spamReason: input.action === 'block' ? 'blocked_sender' : 'user_marked',
        spamPlacedAt: now, spamExpiresAt: new Date(now.getTime() + HOLD_MS),
      } })
      await tx.emailMessageProcessing.deleteMany({ where: { messageId: message.id } })
      await cancelMessageRuns(tx, message.id, now)
    }
    return 'spam'
  }
  if (input.action === 'restore') {
    // This manager vouches for the exact sender; Jev still screens what they wrote.
    await addMailboxSender(tx, { mailboxId: message.mailboxId, list: 'allowed', rule: sender })
  }
  const folder = input.action === 'restore' ? 'screening' : 'inbox'
  await tx.emailMessage.update({ where: { id: message.id }, data: {
    folder, processingVersion: { increment: 1 }, spamReason: null, spamPlacedAt: null, spamExpiresAt: null,
  } })
  await tx.emailMessageProcessing.deleteMany({ where: { messageId: message.id } })
  const stub = isOversizeEmailStub(message)
  await tx.emailMessageProcessing.create({ data: {
    messageId: message.id, version: message.processingVersion + 1,
    screenState: input.action === 'release' ? 'released' : 'pending',
    screenDecision: input.action === 'release' ? { releasedAt: now.toISOString() } : { senderVouched: true },
    indexState: stub ? 'skipped' : 'pending', admissionState: stub ? 'skipped' : 'pending',
  } })
  return folder
})

const cancelMessageRuns = async (tx: Prisma.TransactionClient, messageId: string, now: Date): Promise<void> => {
  const references = await tx.message.findMany({ where: {
    metadata: { path: ['emailInbound', 'messageId'], equals: messageId },
  }, select: { id: true } })
  const ids = references.map((row) => row.id)
  if (!ids.length) return
  await tx.run.updateMany({ where: { triggerMessageId: { in: ids }, status: { in: ['pending', 'running'] } },
    data: { cancelRequestedAt: now } })
  await tx.message.updateMany({ where: { id: { in: ids } }, data: { deletedAt: now } })
}
