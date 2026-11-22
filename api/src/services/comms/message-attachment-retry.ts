import { retryCommsMessageAttachments } from '@nessie/team-admin'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

import { loadCommsConversationAccess } from './access.js'
import { CommsConversationChangeError } from './conversation-changes.js'

export const retryReceivedCommsAttachments = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, messageId: string,
) => {
  const message = await prisma.commsMessage.findUnique({
    where: { id: messageId }, select: { conversationId: true },
  })
  const access = message ? await loadCommsConversationAccess(prisma, actor, message.conversationId) : null
  if (!message || !access) throw new CommsConversationChangeError(404, 'NOT_FOUND', 'Message not found')
  if (!access.permissions.canManage) {
    throw new CommsConversationChangeError(403, 'FORBIDDEN', 'Only a person who manages this channel can retry its files')
  }
  return { retried: await retryCommsMessageAttachments(prisma, messageId) }
}
