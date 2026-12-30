export {
  AGENT_MAIL_UNCONFIGURED,
  normalizeDomain,
  resolveAgentMailReadiness,
  type AgentMailConfig,
  type AgentMailReadiness,
  type AgentMailSettings,
} from './readiness.js'

export {
  addressDomain,
  normalizeAddress,
  normalizeOutboundAddress,
  normalizeMessageId,
  parseReferences,
} from './address.js'

export {
  AGENT_MAIL_SUBDOMAIN,
  INBOUND_MAILBOX_HOURLY_HARD_CAP,
  INBOUND_MAILBOX_HOURLY_LIMIT,
  INBOUND_SENDER_HOURLY_LIMIT,
  READABLE_EMAIL_FOLDERS,
  agentMailAddress,
  agentMailDomain,
  normalizeSenderRule,
  senderMatchesAnyRule,
  senderMatchesRule,
  senderRuleCandidates,
} from './agent-address.js'

export {
  classifyInboundEmail,
  shouldWakeAgent,
  verdictsBlockAutonomy,
  type ClassificationInput,
  type EmailClassification,
  type ReceiptVerdicts,
} from './classification.js'

export {
  buildSnippet,
  decodeHtmlEntities,
  emailPlainText,
  htmlToText,
  looksLikeEmailHtml,
  sanitizeEmailHtml,
  sanitizeComposedEmailHtml,
  type SanitizeEmailHtmlOptions,
  type SanitizeResult,
} from './sanitize-html.js'

export {
  isAllowedSigningCertUrl,
  parseSnsEnvelope,
  verifySnsMessage,
  type CertificateFetch,
  type SnsEnvelope,
  type SnsMessageType,
  type SnsVerificationFailure,
  type SnsVerificationResult,
} from './sns.js'

export {
  bounceIsPermanent,
  parseSesNotification,
  type SesDeliveryEvent,
  type SesInboundReceipt,
  type SesNotification,
} from './ses-events.js'

export { confirmAgentMailSubscription } from './subscription.js'

export { encodedHeaderText, foldedHeader } from './header-lines.js'

export {
  buildOutboundMime,
  parseInboundEmail,
  replySubject,
  type OutboundAttachment,
  type OutboundInlineImage,
  type OutboundEmail,
  type ParsedAttachment,
  type ParsedEmail,
} from './mime.js'

export {
  InboundObjectTooLargeError,
  createAgentMailTransport,
  type AgentMailTransport,
} from './transport.js'

export {
  resolveInboundThreading,
  type ThreadingCandidate,
  type ThreadingDecision,
} from './threading.js'

export {
  MailDialError,
  dialPlain,
  dialTls,
  upgradeToTls,
  type DialOptions,
  type MailDialErrorKind,
  type MailEndpoint,
  type MailSecurity,
} from './dial.js'

export { MailReadAbortedError, MailWire, MailWireError, type MailWireOptions } from './wire.js'
export { watchMailboxChanges, readMailboxStatus, type MailboxStatus } from './mailbox-events.js'

export { ImapError, ImapSession, parseThreadReferenceSets, type ImapPart } from './imap.js'
export { readMailboxMessageParts, type MailboxMessagePart } from './mailbox-message-parts.js'
export { parseMailboxThreadToken } from './mailbox-thread-token.js'
export type { MailboxUidRange } from './mailbox-mail-window.js'

export {
  SmtpError,
  answeredNo,
  closeSmtpSession,
  deliverOverSmtp,
  openSmtpSession,
  runSmtpHandshake,
  sendOverSmtp,
  type SmtpDelivery,
  type SmtpDeliveryOptions,
  type SmtpSession,
  type SmtpStage,
} from './smtp.js'
export { classifySmtpRefusal, statusNamesDeadAddress, type SmtpRefusal } from './smtp-refusal.js'
export { parseDeliveryReport, type DeliveryReport } from './delivery-report.js'
export { mailReasonFromSendFailure, mailReasonFromStatus } from './delivery-reason.js'
export { fileSentCopy, type SentCopyOutcome } from './mailbox-sent-copy.js'
export { readReturnedMail, type ReturnedMail } from './mailbox-returned-mail.js'
export {
  systemRecipientDomainDns, undeliverableRecipientDomains, type RecipientDomainDns,
} from './recipient-domain.js'

export {
  readMailboxMessage,
  readSelectedMailboxMessage,
  readMailboxMailConversation,
  listMailboxMailThreads,
  mailboxSendSessionOver,
  mailboxThreadToken,
  openMailboxSendSession,
  searchMailbox,
  sendFromMailbox,
  testMailboxConnection,
  withImap,
  type MailboxClientOptions,
  type MailboxDelivery,
  type MailboxEndpoints,
  type MailboxSendSession,
  type MailboxMessage,
  type MailboxMailConversation,
  type MailboxMailThreadPage,
  type MailboxSearchQuery,
  type MailboxSearchResult,
  type MailboxSummary,
} from './mailbox-client.js'

export {
  createMailboxDiscoveryService,
  MailboxDiscoveryAddressError,
  parseMailboxDiscoveryAddress,
  type MailboxDiscoveryCapabilities,
  type MailboxDiscoveryDeps,
  type MailboxDiscoveryDns,
  type MailboxDiscoveryFetch,
  type MailboxDiscoveryTimeout,
} from './mailbox-discovery.js'

export {
  MAILBOX_PROBE_BUDGET_MS,
  mailboxProbePortAllowed,
  probeMailboxCapability,
  probeMailboxLeg,
  runImapCapabilityProbe,
  runSmtpCapabilityProbe,
  type MailboxCapabilityProbe,
  type MailboxProbeOptions,
  type MailboxProbeOutcome,
  type MailboxProbeProtocol,
} from './mailbox-probe.js'

export {
  MAILBOX_RESOLVE_BUDGET_MS,
  resolveMailboxEndpoints,
  type MailboxLegFailure,
  type MailboxLegProtocol,
  type MailboxLegRequest,
  type MailboxLegResolution,
  type MailboxResolution,
  type MailboxResolveDeps,
  type MailboxResolveOptions,
  type MailboxResolveRequest,
} from './mailbox-resolve.js'

export {
  MAILBOX_ISPDB,
  MAILBOX_ISPDB_VERSION,
  ispdbForDomain,
  type MailboxIspdbEntry,
} from './mailbox-ispdb.js'

export {
  MAILBOX_PROVIDER_REGISTRY,
  MAILBOX_PROVIDER_REGISTRY_VERSION,
  providerForAutodiscover,
  providerForDomain,
  providerForMx,
  type MailboxProviderRegistryEntry,
} from './provider-registry.js'

export * from './mail-processing.js'
export { readMailboxArrivalHeaders, readSelectedMailboxArrivalHeaders } from './mailbox-arrival-headers.js'
export {
  listMailboxFolders,
  listNormalizedMailboxFolders,
  normalizedMailboxFoldersFromSession,
} from './mailbox-folders.js'
export { isCalendarPart, MAX_CALENDAR_BYTES, parseCalendarInvite } from './ics.js'
export {
  MailboxOrganiseError,
  organiseMailboxThreads,
  organiseSelectedMailboxThreads,
  type MailboxOrganiseAdmission,
  type MailboxOrganiseInput,
  type MailboxOrganiseResult,
} from './mailbox-organise.js'
export { markMailboxMessagesRead, markSelectedMailboxMessagesRead, validateMailboxMarkReadInput,
  type MailboxMarkReadInput } from './mailbox-disposition.js'
