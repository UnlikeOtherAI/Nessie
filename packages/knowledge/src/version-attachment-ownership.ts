import type { Prisma } from '@prisma/client'
import { lockAttachmentOwnershipInTransaction } from '@nessie/db'
import { KnowledgeConflictError } from './errors.js'

/** Version references and chat links serialize without changing drawer ownership. */
export const admitVersionAttachmentInTransaction = async (
  tx: Prisma.TransactionClient, organizationId: string, attachmentId: string | null | undefined,
): Promise<void> => {
  if (!attachmentId) return
  const [row] = await lockAttachmentOwnershipInTransaction(tx, organizationId, [attachmentId])
  if (!row || row.messageId || row.emailMessageId || row.commsMessageId
    || row.taskId || row.taskCommentId || row.executorCommandId) {
    throw new KnowledgeConflictError('The file is unavailable for this document version')
  }
}
