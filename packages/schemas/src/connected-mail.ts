import { z } from 'zod'
import { EmailAttachmentIdsSchema } from './email-attachments.js'

/** Live, provider-owned mail. These records are deliberately never persisted. */
export const ConnectedMailSourceSchema = z.enum(['gmail', 'mailbox', 'microsoft'])
export type ConnectedMailSource = z.infer<typeof ConnectedMailSourceSchema>

/** The only durable pointer an agent may leave to the connected-mail surface. */
export const MailSurfaceDoorwayModeSchema = z.enum(['account', 'thread', 'compose'])
export type MailSurfaceDoorwayMode = z.infer<typeof MailSurfaceDoorwayModeSchema>

/**
 * A provider-neutral, content-free handoff to Mail.
 *
 * This is deliberately a pointer rather than a mail preview. Message metadata
 * is visible to everyone who can read the agent message, while mail content is
 * fetched live through its own entitlement-gated route. Do not add subject,
 * recipient, search, snippet, or body fields here.
 */
export const MailSurfaceDoorwayMetadataSchema = z
  .object({
    source: ConnectedMailSourceSchema,
    accountId: z.string().min(1).max(200),
    mode: MailSurfaceDoorwayModeSchema,
    /** IMAP UIDs and signed thread references are scoped to this exact folder. */
    folder: z.string().trim().min(1).max(200).optional(),
    threadId: z.string().min(1).max(500).optional(),
    /** Bounded structural selection for a person to review in Mail. */
    threadIds: z.array(z.string().min(1).max(500)).min(1).max(10).optional(),
    draftId: z.string().min(1).max(500).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.folder && value.source === 'gmail') {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Gmail doorways use thread/draft references without folders.' })
    }
    if (value.threadIds && new Set(value.threadIds).size !== value.threadIds.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'A review selection cannot repeat a thread.' })
    }
    if (value.mode === 'account' && (value.threadId || value.draftId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'An account doorway cannot carry a thread or draft reference.',
      })
    }
    if (value.mode === 'thread' && (!value.threadId || value.threadIds || value.draftId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'A thread doorway needs only a thread reference.',
      })
    }
    if (value.mode === 'compose' && (value.threadIds || (value.threadId && value.draftId))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'A compose doorway may name a draft or reply thread, not both.',
      })
    }
    if (value.draftId && value.source === 'mailbox') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'SMTP/IMAP compose doorways cannot name a provider draft.',
      })
    }
  })
export type MailSurfaceDoorwayMetadata = z.infer<typeof MailSurfaceDoorwayMetadataSchema>

/** Model input for the safe presentation tool. Identical to durable metadata. */
export const MailPresentToolInputSchema = MailSurfaceDoorwayMetadataSchema
export type MailPresentToolInput = z.infer<typeof MailPresentToolInputSchema>

const PostedMailPresentationSchema = z
  .object({
    messageId: z.string().uuid(),
    reviewUrl: z.string().min(1).max(2000),
  })
  .strict()
const DeferredMailPresentationSchema = z
  .object({
    delivery: z.literal('deferred'),
    reviewUrl: z.string().min(1).max(2000),
  })
  .strict()
/** Unattended mail holds the doorway until its structured notification decision. */
export const MailPresentToolOutputSchema = z.union([
  PostedMailPresentationSchema,
  DeferredMailPresentationSchema,
])
export type MailPresentToolOutput = z.infer<typeof MailPresentToolOutputSchema>

export const ConnectedMailAccountRecordSchema = z.object({
  id: z.string().min(1),
  source: ConnectedMailSourceSchema,
  // A Gmail account's label is its address, so it shares the address bound. At
  // 120 a single long address failed the whole array parse and blanked /mail.
  label: z.string().min(1).max(320),
  address: z.string().min(3).max(320),
  scope: z.enum(['personal', 'shared']),
  status: z.enum(['active', 'needs_reauthorization', 'disabled']),
  canRead: z.boolean(),
  canCompose: z.boolean(),
  canSend: z.boolean(),
})
export type ConnectedMailAccountRecord = z.infer<typeof ConnectedMailAccountRecordSchema>

export const ConnectedMailAttachmentSchema = z.object({
  filename: z.string().min(1).max(500),
  contentType: z.string().min(1).max(200),
  sizeBytes: z.number().int().nonnegative(),
  partId: z.string().min(1).max(200).optional(),
  contentId: z.string().min(1).max(500).optional(),
  inline: z.boolean().optional(),
  /** Entitlement-checked live provider read; never a credential or stored copy. */
  downloadPath: z.string().startsWith('/api/v1/comms/mail/accounts/').max(3000).optional(),
})
export type ConnectedMailAttachment = z.infer<typeof ConnectedMailAttachmentSchema>

export const ConnectedMailAccountRefSchema = z.object({
  source: ConnectedMailSourceSchema,
  accountId: z.string().min(1),
  address: z.string().min(3).max(320),
  label: z.string().min(1).max(320),
  scope: z.enum(['personal', 'shared']),
})
export type ConnectedMailAccountRef = z.infer<typeof ConnectedMailAccountRefSchema>

export const ConnectedMailThreadSummarySchema = z.object({
  id: z.string().min(1),
  from: z.string().max(1000).nullable(),
  subject: z.string().max(1000),
  snippet: z.string().max(1000),
  receivedAt: z.string().datetime().nullable(),
  unread: z.boolean(),
  flagged: z.boolean().optional(),
  replied: z.boolean().optional(),
  forwarded: z.boolean().optional(),
  labelIds: z.array(z.string().max(200)).max(50).optional(),
  folder: z.string().min(1).max(500).optional(),
  accountRef: ConnectedMailAccountRefSchema.optional(),
  hasAttachments: z.boolean(),
  messageCount: z.number().int().positive(),
})
export type ConnectedMailThreadSummary = z.infer<typeof ConnectedMailThreadSummarySchema>

export const ConnectedMailCalendarInviteSchema = z.object({
  uid: z.string().min(1).max(500),
  summary: z.string().max(500),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime().optional(),
  location: z.string().max(500).optional(),
  organizer: z.string().max(320).optional(),
  status: z.enum(['needs_action', 'accepted', 'tentative', 'declined']).optional(),
})
export type ConnectedMailCalendarInvite = z.infer<typeof ConnectedMailCalendarInviteSchema>

export const ConnectedMailFolderRoleSchema = z.enum([
  'inbox', 'flagged', 'drafts', 'sent', 'archive', 'junk', 'trash', 'custom',
])
export type ConnectedMailFolderRole = z.infer<typeof ConnectedMailFolderRoleSchema>

export const ConnectedMailFolderSchema = z.object({
  id: z.string().min(1).max(500),
  name: z.string().min(1).max(500),
  role: ConnectedMailFolderRoleSchema,
  unreadCount: z.number().int().nonnegative(),
  totalCount: z.number().int().nonnegative().optional(),
  selectable: z.boolean().default(true),
})
export type ConnectedMailFolder = z.infer<typeof ConnectedMailFolderSchema>

export const ConnectedMailFoldersResponseSchema = z.object({
  folders: z.array(ConnectedMailFolderSchema),
})
export type ConnectedMailFoldersResponse = z.infer<typeof ConnectedMailFoldersResponseSchema>

export const ConnectedMailAccountSummaryItemSchema = z.object({
  accountId: z.string().uuid(),
  source: ConnectedMailSourceSchema,
  unreadCount: z.number().int().nonnegative(),
  draftCount: z.number().int().nonnegative().optional(),
  status: z.enum(['ok', 'degraded', 'needs_reauthorization']),
})
export type ConnectedMailAccountSummaryItem = z.infer<typeof ConnectedMailAccountSummaryItemSchema>

export const ConnectedMailAccountSummaryResponseSchema = z.object({
  totalUnread: z.number().int().nonnegative(),
  accounts: z.array(ConnectedMailAccountSummaryItemSchema),
})
export type ConnectedMailAccountSummaryResponse = z.infer<typeof ConnectedMailAccountSummaryResponseSchema>

export const ConnectedMailPageSchema = <T extends z.ZodTypeAny>(item: T) => z.object({
  items: z.array(item),
  nextCursor: z.string().min(1).optional(),
  previousCursor: z.string().min(1).optional(),
  /** Provider supplied estimate only; consumers must not display it as exact. */
  estimate: z.number().int().nonnegative().optional(),
})

export const ConnectedMailMessageSchema = z.object({
  /** Gmail sets this from its SENT system label during shared-channel sync. */
  providerSent: z.boolean().optional(),
  id: z.string().min(1),
  /** RFC 5322 Message-ID, normalized by the provider when one was supplied. */
  messageId: z.string().max(1000).nullable(),
  threadId: z.string().min(1),
  from: z.string().max(1000).nullable(),
  to: z.array(z.string().max(1000)).max(100),
  cc: z.array(z.string().max(1000)).max(100),
  /** The original RFC Reply-To, when supplied; not an outgoing From override. */
  replyTo: z.string().max(1000).nullable().optional(),
  subject: z.string().max(1000),
  receivedAt: z.string().datetime().nullable(),
  body: z.string().max(100_000),
  bodyFormat: z.enum(['text', 'html']),
  blockedRemoteContent: z.boolean(),
  /** Structural RFC headers identify automatic, bulk and delivery-status mail. */
  automated: z.boolean().optional(),
  /**
   * A delivery-status notification's own RFC 3464 fields: what the reporting
   * server did, its RFC 3463 status, what the refusing server answered, and
   * the Message-ID of the message that came back. Present only on a
   * notification that carries them.
   */
  deliveryReport: z.object({
    action: z.string().max(100).nullable(),
    /** What the refusing server answered, in its own words. */
    diagnostic: z.string().max(500).nullable(),
    /** The address the report is about; mail forwarded on reports on where it went. */
    finalRecipient: z.string().max(1000).nullable(),
    originalMessageId: z.string().max(1000).nullable(),
    status: z.string().max(20).nullable(),
  }).optional(),
  /** Provider arrival time (IMAP INTERNALDATE), independent of the sender-controlled Date header. */
  arrivedAt: z.string().datetime().nullable().optional(),
  attachments: z.array(ConnectedMailAttachmentSchema).max(100),
  downloadZipPath: z.string().startsWith('/api/v1/comms/mail/accounts/').max(3000).optional(),
  calendarInvite: ConnectedMailCalendarInviteSchema.optional(),
  inReplyTo: z.string().max(1000).nullable(),
  references: z.array(z.string().max(1000)).optional(),
  /**
   * The `References` header a reply to this message carries, oldest first and
   * ending with this message. Every id is spelled as its sender wrote it: other
   * mail systems match them exactly, while `messageId` here is lower-cased for
   * Nessie's own lookups. A client sends it back as `references`.
   */
  replyReferences: z.array(z.string().min(1).max(1000)).max(50).optional(),
})
export type ConnectedMailMessage = z.infer<typeof ConnectedMailMessageSchema>

export const ConnectedMailConversationSchema = z.object({
  id: z.string().min(1),
  messages: z.array(ConnectedMailMessageSchema).max(200),
  /** A bounded provider slice can have unseen older members. */
  earlierMessagesMayExist: z.boolean(),
})
export type ConnectedMailConversation = z.infer<typeof ConnectedMailConversationSchema>

export const ConnectedMailAccountsQuerySchema = z.object({}).strict()
export type ConnectedMailAccountsQuery = z.infer<typeof ConnectedMailAccountsQuerySchema>

export const ConnectedMailThreadFilterSchema = z.enum(['all', 'unread', 'flagged', 'files'])
export type ConnectedMailThreadFilter = z.infer<typeof ConnectedMailThreadFilterSchema>

export const ConnectedMailThreadsQuerySchema = z.object({
  folder: z.string().min(1).max(500).optional(),
  cursor: z.string().min(1).max(2000).optional(),
  query: z.string().trim().min(1).max(500).optional(),
  filter: ConnectedMailThreadFilterSchema.optional(),
  from: z.string().trim().min(1).max(200).optional(),
  to: z.string().trim().min(1).max(200).optional(),
  subject: z.string().trim().min(1).max(200).optional(),
  since: z.string().trim().min(1).max(40).optional(),
  before: z.string().trim().min(1).max(40).optional(),
  unreadOnly: z.union([
    z.boolean(),
    z.enum(['true', 'false']).transform((value) => value === 'true'),
  ]).optional(),
  pageSize: z.coerce.number().int().min(10).max(100).default(25),
}).strict()
export type ConnectedMailThreadsQuery = z.infer<typeof ConnectedMailThreadsQuerySchema>

export const ConnectedMailUnifiedThreadsQuerySchema = z.object({
  cursor: z.string().min(1).max(4000).optional(),
  query: z.string().trim().min(1).max(500).optional(),
  filter: ConnectedMailThreadFilterSchema.optional(),
  from: z.string().trim().min(1).max(200).optional(),
  to: z.string().trim().min(1).max(200).optional(),
  subject: z.string().trim().min(1).max(200).optional(),
  since: z.string().trim().min(1).max(40).optional(),
  before: z.string().trim().min(1).max(40).optional(),
  pageSize: z.coerce.number().int().min(10).max(100).default(25),
}).strict()
export type ConnectedMailUnifiedThreadsQuery = z.infer<typeof ConnectedMailUnifiedThreadsQuerySchema>

/**
 * Both connection tables key on a uuid, so anything else is structurally not an
 * account id. Validating the shape here keeps an unknown, foreign and malformed
 * id indistinguishable: without it a non-uuid reaches Prisma and raises P2023,
 * which surfaces as a 500 rather than the shared NOT_FOUND.
 */
export const ConnectedMailAccountIdSchema = z.string().uuid()

export const ConnectedMailConversationParamsSchema = z.object({
  source: ConnectedMailSourceSchema,
  accountId: ConnectedMailAccountIdSchema,
  threadId: z.string().min(1).max(500),
}).strict()
export type ConnectedMailConversationParams = z.infer<typeof ConnectedMailConversationParamsSchema>

const headerText = (max: number) => z.string().max(max).refine(
  (value) => !/[\r\n]/.test(value),
  'Mail headers cannot contain a line break.',
)
const BARE_EMAIL_PATTERN = new RegExp(
  "^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$",
  'i',
)
// Outbound recipients are envelope addresses, not display headers. Keep this
// check at the browser/API boundary as well as in the MIME preflight: an
// invalid address must not even start an SMTP dial.
export const EmailRecipientSchema = z.string().trim().min(3).max(320).refine(
  (value) => !/[\r\n]/.test(value),
  'Mail headers cannot contain a line break.',
).refine(
  (value) => BARE_EMAIL_PATTERN.test(value),
  'Recipients must be bare email addresses.',
).transform((value) => value.toLowerCase())
const recipients = z.array(EmailRecipientSchema).min(1).max(50)
const optionalRecipients = z.array(EmailRecipientSchema).max(50).optional()

export const ConnectedMailForwardedAttachmentSchema = z.object({
  source: ConnectedMailSourceSchema,
  accountId: z.string().uuid(),
  threadId: z.string().min(1).max(500),
  messageId: z.string().min(1).max(500),
  attachmentIndex: z.number().int().min(0).max(99),
  folder: z.string().min(1).max(500).optional(),
}).strict()
export type ConnectedMailForwardedAttachment = z.infer<typeof ConnectedMailForwardedAttachmentSchema>

/** `from` is intentionally absent: the server derives it from the account. */
export const ConnectedMailComposeInputSchema = z.object({
  /**
   * Whether this email carries the company signature
   * (docs/plans/2026-10-21-email-signatures.md). Absent means the
   * mailbox's own setting; the server appends at the point the body is fixed
   * (draft compose for Gmail, before the fingerprint for SMTP).
   */
  includeSignature: z.boolean().optional(),
  format: z.enum(['plain', 'rich']).optional(),
  holdMs: z.number().int().min(0).max(60_000).optional(),
  attachmentIds: EmailAttachmentIdsSchema.optional(),
  documentIds: z.array(z.string().uuid()).max(10).optional(),
  forwardedAttachments: z.array(ConnectedMailForwardedAttachmentSchema).max(10).optional(),
  retainedAttachmentFingerprints: z.array(z.string().min(1).max(1000)).max(10).optional(),
  to: recipients,
  cc: optionalRecipients,
  bcc: optionalRecipients,
  subject: headerText(500),
  body: z.string().min(1).max(100_000),
  providerThreadId: z.string().min(1).max(500).optional(),
  inReplyTo: z.string().min(1).max(1000).refine(
    (value) => !/[\r\n]/.test(value),
    'Mail headers cannot contain a line break.',
  ).optional(),
  /** The message's own `replyReferences`, so the reply joins its thread everywhere. */
  references: z.array(headerText(1000).pipe(z.string().min(1))).max(50).optional(),
}).strict()
export type ConnectedMailComposeInput = z.infer<typeof ConnectedMailComposeInputSchema>

/** A create-draft retry must reuse this id after a lost browser response. */
export const ConnectedMailDraftCreateInputSchema = ConnectedMailComposeInputSchema.extend({
  idempotencyKey: z.string().uuid(),
}).strict()
export type ConnectedMailDraftCreateInput = z.infer<typeof ConnectedMailDraftCreateInputSchema>

export const ConnectedMailSendInputSchema = ConnectedMailComposeInputSchema.extend({
  expectedFingerprint: z.string().min(1).max(200).optional(),
}).strict()
export type ConnectedMailSendInput = z.infer<typeof ConnectedMailSendInputSchema>

/** SMTP sends use this id to replay a known action, never a provider call. */
export const ConnectedMailboxSendInputSchema = ConnectedMailComposeInputSchema.extend({
  folder: z.string().min(1).max(500).optional(),
  idempotencyKey: z.string().uuid(),
}).strict()
export type ConnectedMailboxSendInput = z.infer<typeof ConnectedMailboxSendInputSchema>

export const ConnectedMailGmailDraftSendInputSchema = z.object({
  draftId: z.string().uuid(),
  expectedFingerprint: z.string().min(1).max(200),
  holdMs: z.number().int().min(0).max(60_000).optional(),
}).strict()
export type ConnectedMailGmailDraftSendInput = z.infer<typeof ConnectedMailGmailDraftSendInputSchema>

export const ConnectedMailMicrosoftDraftSendInputSchema = z.object({
  draftId: z.string().uuid(),
  expectedFingerprint: z.string().min(1).max(200).optional(),
  holdMs: z.number().int().min(0).max(60_000).optional(),
}).strict()
export type ConnectedMailMicrosoftDraftSendInput = z.infer<typeof ConnectedMailMicrosoftDraftSendInputSchema>

/** An explicit human-open write, separate from provider PEEK reads. */
export const ConnectedMailMarkReadInputSchema = z.object({
  folder: z.string().min(1).max(500).optional(),
  messageIds: z.array(z.string().min(1).max(500)).min(1).max(200)
    .refine((ids) => new Set(ids).size === ids.length, 'Messages must be unique'),
}).strict()

export const ConnectedMailOrganiseActionSchema = z.enum([
  'mark_read',
  'mark_unread',
  'flag',
  'unflag',
  'archive',
  'trash',
  'move',
  'labels',
])
export type ConnectedMailOrganiseAction = z.infer<typeof ConnectedMailOrganiseActionSchema>

export const ConnectedMailOrganiseInputSchema = z.object({
  folder: z.string().min(1).max(500).optional(),
  uidValidity: z.number().int().nonnegative().optional(),
  threadIds: z.array(z.string().min(1).max(500)).min(1).max(100)
    .refine((ids) => new Set(ids).size === ids.length, 'Threads must be unique'),
  action: ConnectedMailOrganiseActionSchema,
  targetFolder: z.string().min(1).max(500).optional(),
  addLabelIds: z.array(z.string().min(1).max(200)).max(25).optional(),
  removeLabelIds: z.array(z.string().min(1).max(200)).max(25).optional(),
}).strict()
export type ConnectedMailOrganiseInput = z.infer<typeof ConnectedMailOrganiseInputSchema>

export const ConnectedMailOrganiseResponseSchema = z.object({
  updatedCount: z.number().int().nonnegative(),
  threadIds: z.array(z.string().min(1)),
})
export type ConnectedMailOrganiseResponse = z.infer<typeof ConnectedMailOrganiseResponseSchema>

export const ConnectedMailSaveToDocsInputSchema = z.object({
  folder: z.string().min(1).max(500).optional(),
  spaceId: z.string().uuid(),
  parentPageId: z.string().uuid().optional(),
  title: z.string().trim().min(1).max(300).optional(),
  confirmSharedSpace: z.boolean().optional(),
}).strict()
export type ConnectedMailSaveToDocsInput = z.infer<typeof ConnectedMailSaveToDocsInputSchema>

export const ConnectedMailSaveToDocsResponseSchema = z.object({
  pageId: z.string().uuid(),
  spaceId: z.string().uuid(),
  title: z.string(),
  attachmentId: z.string().uuid(),
})
export type ConnectedMailSaveToDocsResponse = z.infer<typeof ConnectedMailSaveToDocsResponseSchema>

export const ChannelsInboxUnreadChannelSchema = z.object({
  channelId: z.string().uuid(),
  threadId: z.string().uuid().optional(),
  label: z.string(),
  preview: z.string(),
  unreadCount: z.number().int().nonnegative(),
  lastMessageAt: z.string().datetime(),
  href: z.string().startsWith('/channels/'),
})

export const ChannelsInboxUnreadProjectSchema = z.object({
  projectId: z.string().uuid(),
  name: z.string(),
  icon: z.string().nullable(),
  pictureUrl: z.string().nullable(),
  unreadCount: z.number().int().positive(),
  channels: z.array(ChannelsInboxUnreadChannelSchema),
})

export const ChannelsInboxUnreadResponseSchema = z.object({
  projects: z.array(ChannelsInboxUnreadProjectSchema),
  direct: z.array(ChannelsInboxUnreadChannelSchema),
  shared: z.array(ChannelsInboxUnreadChannelSchema),
  projectsUnreadTotal: z.number().int().nonnegative(),
  directUnreadTotal: z.number().int().nonnegative(),
  sharedUnreadTotal: z.number().int().nonnegative(),
  threadsUnreadTotal: z.number().int().nonnegative(),
})
export type ChannelsInboxUnreadResponse = z.infer<typeof ChannelsInboxUnreadResponseSchema>

export const ChannelsInboxMarkReadInputSchema = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal('project'), projectId: z.string().uuid() }).strict(),
  z.object({ scope: z.literal('channel'), channelId: z.string().uuid() }).strict(),
  z.object({ scope: z.literal('direct') }).strict(),
  z.object({ scope: z.literal('shared') }).strict(),
  z.object({ scope: z.literal('threads') }).strict(),
])
export type ChannelsInboxMarkReadInput = z.infer<typeof ChannelsInboxMarkReadInputSchema>

export const CreateTicketFromMailInputSchema = z.object({
  folder: z.string().min(1).max(500).optional(),
  projectId: z.string().uuid(),
  title: z.string().trim().min(1).max(300).optional(),
  description: z.string().max(20_000).optional(),
  includeAttachments: z.boolean().optional(),
  confirmSharedProject: z.boolean().optional(),
}).strict()

export const MailCalendarRsvpInputSchema = z.object({
  folder: z.string().min(1).max(500).optional(),
  messageId: z.string().min(1).max(500),
  inviteUid: z.string().min(1).max(500).optional(),
  response: z.enum(['accept', 'tentative', 'decline']),
}).strict()

export const ShareMailToChannelInputSchema = z.object({
  folder: z.string().min(1).max(500).optional(),
  channelId: z.string().uuid(),
  threadId: z.string().uuid().optional(),
  includeExcerpt: z.boolean().optional(),
  note: z.string().max(2000).optional(),
  confirmSharedChannel: z.boolean().optional(),
}).strict()
