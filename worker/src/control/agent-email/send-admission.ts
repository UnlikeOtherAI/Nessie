import type { PrismaClient } from '@prisma/client'
import { mailboxInstructions } from './instructions.js'

/** A queued reviewed reply is still this exact admitted receipt when it reaches SES. */
export const assertQueuedEmailReceiptAdmission = async (
  prisma: PrismaClient, message: { mailboxId: string; conversationId: string; sentByRunId: string | null },
): Promise<void> => {
  if (!message.sentByRunId) return
  const run = await prisma.run.findUnique({ where: { id: message.sentByRunId },
    select: { cancelRequestedAt: true, status: true,
      triggerMessage: { select: { metadata: true, deletedAt: true } } } })
  if (run?.cancelRequestedAt || run?.status === 'cancelled') throw new Error('Mail reply was cancelled')
  const metadata = run?.triggerMessage?.metadata
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata) || !('emailInbound' in metadata)) return
  const reference = metadata.emailInbound
  if (run?.triggerMessage?.deletedAt || !reference || typeof reference !== 'object' || Array.isArray(reference)
    || typeof reference.messageId !== 'string' || reference.mailboxId !== message.mailboxId
    || reference.conversationId !== message.conversationId) throw new Error('Mail reply receipt is no longer admitted')
  const source = await prisma.emailMessage.findFirst({ where: { id: reference.messageId,
    mailboxId: message.mailboxId, conversationId: message.conversationId, folder: 'inbox', deletedAt: null,
    processing: { admissionState: 'admitted' } },
    select: { processing: { select: { admissionDecision: true, authorizationOrigin: true } },
      mailbox: { select: { inferenceOrigin: true, incomingInstructions: true,
        agent: { select: { systemPrompt: true } } } } } })
  const decision = source?.processing?.admissionDecision
  if (!source || !decision || typeof decision !== 'object' || Array.isArray(decision)
    || decision.instruction !== mailboxInstructions(source.mailbox)
    || JSON.stringify(source.processing?.authorizationOrigin) !== JSON.stringify(source.mailbox.inferenceOrigin)) {
    throw new Error('Mail reply instruction or receipt changed')
  }
}
