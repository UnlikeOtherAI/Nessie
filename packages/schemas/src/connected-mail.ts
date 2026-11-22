import { z } from 'zod'
import { EmailAttachmentIdsSchema } from './email-attachments.js'

/** Live, provider-owned mail. These records are deliberately never persisted. */
export const ConnectedMailSourceSchema = z.enum(['gmail', 'mailbox'])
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
    if (value.folder && value.source !== 'mailbox') {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Only an IMAP doorway carries a folder.' })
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
    if (value.draftId && value.source !== 'gmail') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Only Gmail compose doorways may name a provider draft.',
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
  /** Entitlement-checked live provider read; never a credential or stored copy. */
  downloadPath: z.string().startsWith('/api/mail/accounts/').max(3000).optional(),
})
export type ConnectedMailAttachment = z.infer<typeof ConnectedMailAttachmentSchema>

export const ConnectedMailThreadSummarySchema = z.object({
  id: z.string().min(1),
  from: z.string().max(1000).nullable(),
  subject: z.string().max(1000),
  snippet: z.string().max(1000),
  receivedAt: z.string().datetime().nullable(),
  unread: z.boolean(),
  hasAttachments: z.boolean(),
  messageCount: z.number().int().positive(),
})
export type ConnectedMailThreadSummary = z.infer<typeof ConnectedMailThreadSummarySchema>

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
  inReplyTo: z.string().max(1000).nullable(),
  references: z.array(z.string().max(1000)).optional(),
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

export const ConnectedMailThreadsQuerySchema = z.object({
  folder: z.string().min(1).max(500).optional(),
  cursor: z.string().min(1).max(2000).optional(),
  query: z.string().trim().min(1).max(500).optional(),
  unreadOnly: z.union([
    z.boolean(),
    z.enum(['true', 'false']).transform((value) => value === 'true'),
  ]).optional(),
  pageSize: z.coerce.number().int().min(10).max(100).default(25),
}).strict()
export type ConnectedMailThreadsQuery = z.infer<typeof ConnectedMailThreadsQuerySchema>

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

/** `from` is intentionally absent: the server derives it from the account. */
export const ConnectedMailComposeInputSchema = z.object({
  /**
   * Whether this email carries the company signature
   * (docs/plans/2026-10-21-email-signatures.md). Absent means the
   * mailbox's own setting; the server appends at the point the body is fixed
   * (draft compose for Gmail, before the fingerprint for SMTP).
   */
  includeSignature: z.boolean().optional(),
  attachmentIds: EmailAttachmentIdsSchema.optional(),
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
}).strict()
export type ConnectedMailGmailDraftSendInput = z.infer<typeof ConnectedMailGmailDraftSendInputSchema>

/** An explicit human-open write, separate from provider PEEK reads. */
export const ConnectedMailMarkReadInputSchema = z.object({
  folder: z.string().min(1).max(500).optional(),
  messageIds: z.array(z.string().min(1).max(500)).min(1).max(200)
    .refine((ids) => new Set(ids).size === ids.length, 'Messages must be unique'),
}).strict()
