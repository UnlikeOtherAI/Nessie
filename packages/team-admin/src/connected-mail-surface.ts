/** A person's live mail: reading, organising and sending, across all three providers. */
export * from './connected-mail.js'
export { readConnectedMailAttachment } from './connected-mail-attachments.js'
export { markConnectedMailConversationRead } from './connected-mail-read-state.js'
export * from './mailbox-send-actions.js'
export { ClientsDispatchRequired } from './mailbox-send-claim.js'
export {
  dispatchHeldMailboxSend,
  MAILBOX_UNDO_MAX_MS,
  MAILBOX_UNDO_MIN_MS,
  sweepDueMailboxSends,
  undoHeldMailboxSend,
  type HeldMailboxSendDeps,
  type HeldMailboxSendOutcome,
} from './mailbox-held-sends.js'
export { draftDeliveryOf, readDraftDelivery } from './draft-delivery.js'
export {
  mailboxDeliveryOf, readMailboxDelivery, type SentEmailDelivery, type SentEmailRef,
} from './mailbox-delivery.js'
export { expectReturnedMail, sweepMailboxFollowUps, type MailboxFollowUpDeps } from './mailbox-send-follow-up.js'
export {
  requireDeliverableRecipients, UndeliverableRecipientError, type RecipientDomainDeps,
} from './recipient-domains.js'
export {
  listConnectedMailFolders,
  organiseConnectedMailThreads,
  type ConnectedMailOrganiseResult,
} from './connected-mail-organise.js'
export {
  CONNECTED_MAIL_SEARCH_ACCOUNT_MS,
  createConnectedMailSearchGenerator,
  listUnifiedConnectedMailThreads,
  type ConnectedMailDegradedAccount,
  type ConnectedMailSearchOptions,
  type ConnectedMailUnifiedPage,
} from './connected-mail-unified.js'
export * from './microsoft-drafts.js'
