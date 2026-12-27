/**
 * Ticket work in an agent DM's project conversation
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D2): its card,
 * its news, the steer a conversation forwards into its workspace, and the
 * reconcile that brings existing work over.
 */
export {
  ensureTicketWorkCard, lockProgressCard, lockTicketWorkCard, ticketTitleSpan,
  ticketWorkCardMessageId, ticketWorkStartedText,
  type TicketWorkCardOutcome, type TicketWorkCardRefusal,
} from './ticket-work-card.js'
export { prepareTicketCardRecipient, ticketWorkCardRoom, type TicketWorkCardRoom } from './ticket-work-card-room.js'
export {
  MOVED_TICKET_PHRASE, postTicketWorkNews, ticketWorkNewsMessageId, ticketWorkNewsText, type TicketWorkNewsOutcome,
} from './ticket-work-news.js'
export { reconcileTicketWorkCards } from './ticket-work-card-reconcile.js'
