import type { Prisma } from '@prisma/client'

/** Link the sender's finished uploads before the message and its wake become visible. */
export const linkMessageAttachments = async (tx: Prisma.TransactionClient, input: {
  attachmentIds?: string[]
  organizationId: string
  uploaderId: string
  messageId: string
}): Promise<number> => {
  if (!input.attachmentIds?.length) return 0
  const linked = await tx.attachment.updateMany({
    where: {
      id: { in: input.attachmentIds },
      organizationId: input.organizationId,
      uploaderId: input.uploaderId,
      messageId: null,
      // A run's executor image retains the run's disclosure; it is not a staged upload.
      executorCommandId: null,
      // A file sent to a Clients customer is that conversation's.
      commsMessageId: null,
    },
    data: { messageId: input.messageId },
  })
  return linked.count
}
