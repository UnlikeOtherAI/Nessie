import type { PrismaClient } from '@prisma/client'
import { readTicketWorkStarted } from '@nessie/schemas'

/**
 * Which exchange a person's message belongs to, and whether that exchange is
 * under a ticket work card (docs/plans/2026-12-17-agent-conversation-organisation.md
 * → D2 "Answering"). The run's facts (`ticketCardExchangeFacts`) and the steer
 * writer (`forwardTicketSteer`) both ask these two, so the prompt never sends
 * the model towards a forward the writer then refuses.
 *
 * - A reply's exchange is its own root. The run's anchor
 *   (`resolveReplyRootMessageId`, persisted as `replyRootMessageId`) is that
 *   same root, or missing; any other anchor disagrees with the message.
 * - A top-level message's exchange is the run's anchor when that is another
 *   message: in a one-to-one DM Jev may place the answer under an earlier
 *   exchange it goes back to. An anchor on the message itself, or none, is no
 *   exchange.
 */
export type MessageExchange = { kind: 'exchange'; rootMessageId: string | null } | { kind: 'mismatch' }

export const messageExchangeOf = (input: {
  messageId: string
  messageRootId: string | null
  runAnchor: string | null | undefined
}): MessageExchange => {
  const anchor = input.runAnchor ?? null
  if (input.messageRootId) {
    return anchor === null || anchor === input.messageRootId
      ? { kind: 'exchange', rootMessageId: input.messageRootId }
      : { kind: 'mismatch' }
  }
  return { kind: 'exchange', rootMessageId: anchor !== null && anchor !== input.messageId ? anchor : null }
}

/**
 * The ticket work card an exchange is under: `none` outside an exchange or
 * under anything else, `unreadable` when its root is gone from this
 * conversation, else the card's work. A card is the agent's own "Started
 * work" message in this very conversation.
 */
export type ExchangeCard =
  | { kind: 'none' }
  | { kind: 'unreadable' }
  | { kind: 'card'; workId: string; taskId: string }

export const cardOfExchange = async (
  prisma: Pick<PrismaClient, 'message'>,
  input: { threadId: string; agentId: string; rootMessageId: string | null },
): Promise<ExchangeCard> => {
  if (!input.rootMessageId) return { kind: 'none' }
  const root = await prisma.message.findFirst({
    where: { id: input.rootMessageId, threadId: input.threadId, deletedAt: null },
    select: { role: true, agentId: true, metadata: true },
  })
  if (!root) return { kind: 'unreadable' }
  const card = root.role === 'assistant' && root.agentId === input.agentId ? readTicketWorkStarted(root.metadata) : null
  return card ? { kind: 'card', workId: card.workId, taskId: card.taskId } : { kind: 'none' }
}
