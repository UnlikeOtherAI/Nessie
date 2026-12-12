export * from './agent-mailbox-display.js'
export { disconnectClientsEmail } from './comms-email-disconnect.js'
export * from './agent-mailbox-senders.js'
export * from './agent-email-subscriptions.js'
export * from './agent-email-subscriber-content.js'
export { readUoaTeamNames, type TeamNameDeps } from './uoa-team-names.js'
export {
  AgentMailboxError,
  assertMailboxEligible,
  ensureAgentMailbox,
  MAILBOX_SELECT,
  mailboxRecord,
  loadAgentMailbox,
  resolveMailboxByAddress,
  updateAgentMailbox,
  type EnsureMailboxInput,
  type MailboxAgent,
  type MailboxRecord,
  type MailboxRefusal,
  type UpdateMailboxInput,
} from './agent-mailbox.js'

export {
  GmailDraftError,
  composeDraftForUser,
  updateDraftForUser,
  readDraftForUser,
  sendDraftForUser,
  dispatchClaimedDraft,
  resolveStaleGmailDispatches,
  resolveStaleGmailDraftValidations,
  resolveStaleGmailDraftUpdates,
  undoHeldSend,
  discardDraftForUser,
  attachDraftMessage,
  fingerprintDraft,
  type GmailDraftActionRecord,
  type GmailDraftDeps,
  type GmailDraftErrorCode,
  type SendDraftResult,
} from './gmail-drafts.js'

export {
  SEND_GRANT_DURATIONS,
  expiryForSendGrant,
  hasStandingSendAuthorization,
  grantSendAuthorization,
  revokeSendAuthorization,
  listSendAuthorizations,
  resolveStandingConsentForToolCall,
  loadLiveSendGrant,
  recordSendDecision,
  type LiveSendGrant,
  type StandingConsentDecision,
  type SendGrantDuration,
  type SendGrantRecord,
} from './send-authorization.js'

export {
  MailboxConnectionError,
  createMailboxConnection,
  listMailboxConnectionsForUser,
  mailboxConnectionFailureMessage,
  mailboxConnectionTestFailure,
  mailboxResolutionRefusal,
  presentMailboxConnection,
  type ActingMember as MailboxActingMember,
  type CreateMailboxConnectionInput,
  type MailboxConnectionRefusal,
  type MailboxConnectionTestFailure,
} from './mailbox-connections.js'

export {
  deleteMailboxConnection,
  isCredentialRejection,
  listManageableMailboxConnectionsForUser,
  loadManageableMailboxConnection,
  verifyMailboxConnection,
} from './mailbox-connection-management.js'

export {
  allowedGmailConnectionIdsForAgent, gmailInboxUsable, grantNewAssistantPrivateMailboxAccess,
  grantOwnerAssistantMailboxAccess, hasGmailMailboxAgentAccess, hasGmailMailboxScopes,
  mailboxPersonalAssistantWhere, setMailboxAgentAccess,
} from './mailbox-agent-access.js'

export { adoptableClientsMailbox, adoptClientsMailboxAsPrivate } from './mailbox-adopt.js'

export {
  loadEditableMailboxConnection,
  mailboxEditAuthority,
  readEditableMailboxConnection,
  updateMailboxConnection,
  type UpdateMailboxConnectionInput,
} from './mailbox-connection-update.js'

export {
  MailboxCredentialMissingError,
  mailboxDialOptions,
  mailboxEndpointsFor,
  type MailboxConnectionRow,
} from './mailbox-connection-endpoints.js'

export {
  MailboxAccessError,
  listReachableMailboxes,
  markMailboxNeedsReauthorization,
  openMailboxEndpoints,
  resolveMailboxForToolCall,
  type MailboxAccessErrorCode,
  type ReachableMailbox,
} from './mailbox-connection-access.js'

export {
  ConnectedMailPresentationError,
  resolveConnectedMailPresentationAccess,
  type ConnectedMailPresentationAccess,
} from './connected-mail-presentation.js'

export { MailboxFolderBaselinesSchema, MailboxFolderStatusSchema, mergeMailboxFolderBaselines,
  type MailboxFolderBaselines } from './mailbox-folder-baselines.js'
