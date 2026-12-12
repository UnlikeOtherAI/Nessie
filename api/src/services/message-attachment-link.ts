import { AGENT_PORTRAIT_OWNER_KIND, lockAttachmentOwnershipInTransaction } from '@nessie/db'
import type { Prisma } from '@prisma/client'

/** Link the sender's finished uploads before the message and its wake become visible. */
export const linkMessageAttachments = async (tx: Prisma.TransactionClient, input: {
  attachmentIds?: string[]
  organizationId: string
  uploaderId: string
  messageId: string
}): Promise<number> => {
  if (!input.attachmentIds?.length) return 0
  await lockAttachmentOwnershipInTransaction(tx, input.organizationId, input.attachmentIds)
  // File-node versions have no Attachment relation; exclude their exact IDs
  // before the conditional claim alongside scalar ownership markers.
  const versions = await tx.knowledgePageVersion.findMany({
    where: { attachmentId: { in: input.attachmentIds } }, select: { attachmentId: true },
  })
  const linked = await tx.attachment.updateMany({
    where: {
      id: { in: input.attachmentIds },
      organizationId: input.organizationId,
      uploaderId: input.uploaderId,
      messageId: null,
      knowledgePageId: null,
      emailMessageId: null,
      taskId: null,
      taskCommentId: null,
      NOT: { id: { in: versions.flatMap((version) => version.attachmentId ? [version.attachmentId] : []) } },
      // A run's executor image retains the run's disclosure; it is not a staged upload.
      executorCommandId: null,
      agentPortraits: { none: { ownerKind: AGENT_PORTRAIT_OWNER_KIND.PERSONAL_ASSISTANT } },
      // A file sent to a Clients customer is that conversation's.
      commsMessageId: null,
    },
    data: { messageId: input.messageId },
  })
  return linked.count
}
