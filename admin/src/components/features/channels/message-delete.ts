import { readTicketWorkStarted } from '@nessie/schemas'

/**
 * What a message's delete confirmation says beyond "This cannot be undone":
 * an announcement's outstanding acknowledgements, or a ticket work card's news.
 */
export type MessageDeleteConsequence = 'announcement' | 'ticket_news'

/**
 * Whether the reader is offered Delete on an agent's ticket work card: its
 * "Started work" message (the `ticketWorkStarted` marker the card writer
 * stamps, read by the same `readTicketWorkStarted` the card renders from), as
 * a top-level message in a one-to-one DM — the only room the card writer posts
 * one into, the person's own DM with the agent. Deleting it mutes that work's
 * news there (docs/plans/2026-12-17-agent-conversation-organisation.md → D2).
 * The server decides (`softDeleteMessage`): this only offers the action where
 * it will be admitted. Never offered in a group DM or a channel.
 */
export const canDeleteTicketWorkCard = (input: {
  message: { role: string; rootMessageId?: string | null; metadata?: unknown; deletedAt?: string | null }
  room: { type: string; isGroupDm?: boolean } | null | undefined
  readOnly: boolean
}): boolean => {
  const { message, room } = input
  return !input.readOnly && room?.type === 'dm' && room.isGroupDm !== true
    && message.role === 'assistant' && !message.rootMessageId && !message.deletedAt
    && readTicketWorkStarted(message.metadata) !== null
}

/** The consequence a message's delete confirmation names, if any. */
export const messageDeleteConsequence = (input: {
  requiresConfirmation?: boolean
  ticketWorkCard: boolean
}): MessageDeleteConsequence | undefined =>
  input.requiresConfirmation ? 'announcement' : input.ticketWorkCard ? 'ticket_news' : undefined
