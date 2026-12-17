import { Prisma } from '@prisma/client'

export type AttachmentOwnershipRow = {
  id: string
  messageId: string | null
  emailMessageId: string | null
  commsMessageId: string | null
  taskId: string | null
  taskCommentId: string | null
  executorCommandId: string | null
  knowledgePageId: string | null
}

/** All ownership writers lock the same rows in UUID order before reading references. */
export const lockAttachmentOwnershipInTransaction = async (
  tx: Prisma.TransactionClient, organizationId: string, attachmentIds: readonly string[],
): Promise<AttachmentOwnershipRow[]> => {
  const ids = [...new Set(attachmentIds)].sort()
  if (!ids.length) return []
  return tx.$queryRaw<AttachmentOwnershipRow[]>(Prisma.sql`
    SELECT id, message_id AS "messageId", email_message_id AS "emailMessageId",
      comms_message_id AS "commsMessageId", task_id AS "taskId",
      task_comment_id AS "taskCommentId", executor_command_id AS "executorCommandId",
      knowledge_page_id AS "knowledgePageId"
    FROM attachments
    WHERE organization_id = ${organizationId}::uuid
      AND id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
    ORDER BY id FOR UPDATE
  `)
}
