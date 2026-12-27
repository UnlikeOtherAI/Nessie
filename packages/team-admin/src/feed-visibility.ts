/**
 * What a person sees in a room and has not read, its own entry beside the
 * barrel (`@nessie/team-admin/feed-visibility`): the messages the feed draws,
 * the threads that count towards their room, the ticket workspaces a reader
 * may open, and the unread predicate over them.
 */
export { automaticUnreadSql, loadUnreadReplyCounts,
  messageReadStateJoins, unreadMessagePredicate } from './message-unread.js'
export {
  afterUpdatedWhere, feedVisibleMessageSql, readAdmittedInBatches, spokenThreadIds,
} from './feed-visible-message.js'
export { loadRoomCountedThreadIds, roomCountedThreadSql } from './room-counted-thread.js'
export {
  admittedTicketWorkspaceOrOtherWhere, ticketWorkAccessFor, ticketWorkspaceAdmissionWhere, type TicketWorkAccess,
} from './ticket-workspace-admission.js'
