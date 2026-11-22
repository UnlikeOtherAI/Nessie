import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

import { loadCommsConversationAccess } from './access.js'
import { CommsConversationChangeError } from './conversation-changes.js'

export const setCommsMessageNoReplyNeeded = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  messageId: string,
  expectedRevision: number,
  noReplyNeeded: boolean,
) => {
  const message = await prisma.commsMessage.findUnique({
    where: { id: messageId },
    select: {
      id: true,
      conversationId: true,
      kind: true,
      importedAt: true,
      repliedAt: true,
      noReplyNeededAt: true,
    },
  })
  if (!message) throw new CommsConversationChangeError(404, 'NOT_FOUND', 'Message not found')
  const access = await loadCommsConversationAccess(
    prisma, actor, message.conversationId,
  )
  if (!access?.permissions.canUpdateState) {
    throw new CommsConversationChangeError(404, 'NOT_FOUND', 'Message not found')
  }
  if (message.kind !== 'inbound' || message.importedAt || message.repliedAt
    || (noReplyNeeded === Boolean(message.noReplyNeededAt))) {
    throw new CommsConversationChangeError(409, 'DISPOSITION_UNAVAILABLE', 'This message cannot be changed')
  }
  const changed = await prisma.$transaction(async (tx) => {
    const claim = await tx.commsConversation.updateMany({
      where: {
        id: message.conversationId,
        organizationId: actor.tenant.organizationId,
        revision: expectedRevision,
      },
      data: {
        revision: { increment: 1 },
        sendFenceRevision: { increment: 1 },
      },
    })
    if (claim.count !== 1) return false
    await tx.commsMessage.update({
      where: { id: message.id },
      data: { noReplyNeededAt: noReplyNeeded ? new Date() : null },
    })
    await tx.commsActivity.create({
      data: {
        organizationId: actor.tenant.organizationId,
        conversationId: message.conversationId,
        messageId: message.id,
        actorUserId: actor.actor.actorId,
        kind: noReplyNeeded ? 'no_reply_needed' : 'reply_required',
        detail: {
          from: noReplyNeeded ? 'needs_reply' : 'no_reply_needed',
          to: noReplyNeeded ? 'no_reply_needed' : 'needs_reply',
        },
      },
    })
    const oldest = await tx.commsMessage.findFirst({
      where: {
        conversationId: message.conversationId,
        kind: 'inbound',
        importedAt: null,
        repliedAt: null,
        noReplyNeededAt: null,
      },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      select: { occurredAt: true },
    })
    await tx.commsConversation.update({
      where: { id: message.conversationId },
      data: {
        oldestNeedsReplyAt: oldest?.occurredAt ?? null,
        state: oldest ? 'needs_reply' : 'resolved',
        resolutionOutcome: oldest ? null : 'no_action_required',
      },
    })
    return true
  })
  if (!changed) {
    throw new CommsConversationChangeError(409, 'CONVERSATION_CHANGED', 'The conversation changed; reload it')
  }
  return { revision: expectedRevision + 1 }
}
