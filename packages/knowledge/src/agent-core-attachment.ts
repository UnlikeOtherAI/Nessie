import type { Prisma } from '@prisma/client'

import { KnowledgeConflictError } from './errors.js'

/** Bind only a fresh, unowned FileService upload to its canonical page. */
export const bindStagedCoreAttachment = async (
  tx: Prisma.TransactionClient,
  input: {
    attachmentId: string
    organizationId: string
    pageId: string
    teamId: string | null
  },
): Promise<void> => {
  const where = {
    id: input.attachmentId,
    organizationId: input.organizationId,
    teamId: input.teamId,
    isolationState: 'active',
  }
  const attachment = await tx.attachment.findFirst({
    where,
    select: {
      knowledgePageId: true,
      messageId: true,
      emailMessageId: true,
      taskId: true,
      taskCommentId: true,
      executorCommandId: true,
    },
  })
  if (!attachment || attachment.knowledgePageId !== null || attachment.messageId !== null
    || attachment.emailMessageId !== null || attachment.taskId !== null
    || attachment.taskCommentId !== null || attachment.executorCommandId !== null) {
    throw new KnowledgeConflictError('Core instruction attachment is outside its staged ownership scope')
  }

  const claimed = await tx.attachment.updateMany({
    where: {
      ...where,
      knowledgePageId: null,
      messageId: null,
      emailMessageId: null,
      taskId: null,
      taskCommentId: null,
      executorCommandId: null,
    },
    data: { knowledgePageId: input.pageId },
  })
  if (claimed.count !== 1) {
    throw new KnowledgeConflictError('Core instruction attachment ownership changed during publication')
  }
}
