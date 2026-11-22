import { z } from 'zod'
import { CommsMessageAttachmentSchema } from './customer-comms.js'
import { MailboxSignatureSettingsSchema, UpdateMailboxSignatureSettingsBodySchema } from './email-signature.js'
import { MESSAGE_ATTACHMENT_LIMIT } from '@nessie/executor-protocol/messaging'

/**
 * Queue topics and API contracts for hosted agent mailboxes.
 * See docs/plans/2026-09-02-agent-email.md.
 */

/**
 * `agent-email.inbound.process` — one verified SNS notification from the
 * deployment's SES topic. The public route verifies the signature and the topic
 * before enqueuing, then the worker parses, routes on the receipt envelope, and
 * claims the delivery exactly once.
 */
export const AGENT_EMAIL_INBOUND_TOPIC = 'agent-email.inbound.process'
export const AGENT_EMAIL_SEND_TOPIC = 'agent-email.send'
export const AGENT_EMAIL_RETENTION_TOPIC = 'agent-email.retention.sweep'

export const AgentEmailInboundJobPayloadSchema = z.object({
  /** The inner SNS `Message` string, already signature-verified. */
  sesPayload: z.string().min(1),
  snsMessageId: z.string().min(1),
  receivedAt: z.string(),
})
export type AgentEmailInboundJobPayload = z.infer<typeof AgentEmailInboundJobPayloadSchema>

export const AgentEmailSendJobPayloadSchema = z.object({
  emailMessageId: z.string().uuid(),
  organizationId: z.string().uuid(),
})
export type AgentEmailSendJobPayload = z.infer<typeof AgentEmailSendJobPayloadSchema>

export const AgentEmailRetentionJobPayloadSchema = z.object({
  limit: z.number().int().positive().max(1000).optional(),
})
export type AgentEmailRetentionJobPayload = z.infer<typeof AgentEmailRetentionJobPayloadSchema>

// ── API contracts ───────────────────────────────────────────────────────────

export const AgentMailboxSendPolicySchema = z.enum(['approval', 'auto_reply', 'auto'])
export type AgentMailboxSendPolicy = z.infer<typeof AgentMailboxSendPolicySchema>

export const AGENT_MAIL_INSTRUCTIONS_MAX_LENGTH = 4000

export const AgentMailboxRecordSchema = z.object({
  id: z.string().uuid(),
  agentId: z.string().uuid(),
  enabled: z.boolean(),
  canSend: z.boolean(),
  canManage: z.boolean(),
  address: z.string(),
  domain: z.string(),
  channelId: z.string().uuid(),
  status: z.enum(['active', 'suspended']),
  statusReason: z.string().nullable(),
  sendPolicy: AgentMailboxSendPolicySchema,
  /** The agent's own name in its mail (a Personal Assistant's is its person's, with `.PA`). */
  displayName: z.string().nullable(),
  /** The From name recipients see, `{agent name} - {team name}`; null when the team's name could not be read. */
  senderName: z.string().nullable(),
  /** What the agent does with incoming mail, written by the people who manage it. */
  incomingInstructions: z.string().nullable(),
  /** Company email signature settings (docs/plans/2026-10-21-email-signatures.md). */
  signature: MailboxSignatureSettingsSchema,
  createdAt: z.string(),
})
export type AgentMailboxRecord = z.infer<typeof AgentMailboxRecordSchema>

export const UpdateAgentMailboxBodySchema = z
  .object({
    enabled: z.boolean().optional(),
    canSend: z.boolean().optional(),
    sendPolicy: AgentMailboxSendPolicySchema.optional(),
    displayName: z.string().min(1).max(120).nullable().optional(),
    incomingInstructions: z.string().max(AGENT_MAIL_INSTRUCTIONS_MAX_LENGTH).nullable().optional(),
    signature: UpdateMailboxSignatureSettingsBodySchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Provide at least one field to update.',
  })
export type UpdateAgentMailboxBody = z.infer<typeof UpdateAgentMailboxBodySchema>

export const EmailConversationRecordSchema = z.object({
  id: z.string().uuid(),
  subject: z.string(),
  participants: z.array(z.string()),
  threadId: z.string().uuid(),
  lastMessageAt: z.string(),
  messageCount: z.number().int().nonnegative(),
  snippet: z.string(),
  /** Derived from live rows, never a stored aggregate. */
  awaitingApproval: z.boolean(),
  hasBounce: z.boolean(),
})
export type EmailConversationRecord = z.infer<typeof EmailConversationRecordSchema>

/**
 * Where a hosted message sits. Received mail waits in `screening` until Jev
 * has checked it; `quarantine` holds mail Jev flagged, `spam` everything the
 * structural checks refused. Neither is indexed or shown to the agent.
 */
export const EmailFolderSchema = z.enum(['inbox', 'sent', 'screening', 'quarantine', 'spam'])
export type EmailFolder = z.infer<typeof EmailFolderSchema>
/** The folders people can open in an agent's inbox. */
export const AgentMailboxFilterSchema = z.enum(['inbox', 'sent', 'quarantine', 'spam'])
export type AgentMailboxFilter = z.infer<typeof AgentMailboxFilterSchema>

/** Why a message is held: a fixed vocabulary the inbox explains in each language. */
export const EmailHoldReasonSchema = z.enum(['malware', 'authentication_failed', 'provider_spam', 'user_marked',
  'sender_not_allowed', 'sender_unverified', 'blocked_sender', 'rate_limited', 'prompt_injection', 'too_long_to_screen'])
export type EmailHoldReason = z.infer<typeof EmailHoldReasonSchema>

export const EmailMessageRecordSchema = z.object({
  id: z.string().uuid(),
  folder: EmailFolderSchema,
  /** Why a Spam or Quarantine message is held; null otherwise. */
  holdReason: EmailHoldReasonSchema.nullable(),
  spamExpiresAt: z.string().nullable(),
  direction: z.enum(['inbound', 'outbound']),
  fromAddress: z.string(),
  fromName: z.string().nullable(),
  toAddresses: z.array(z.string()),
  ccAddresses: z.array(z.string()),
  subject: z.string(),
  textBody: z.string(),
  htmlBody: z.string().nullable(),
  snippet: z.string(),
  classification: z.enum(['normal', 'bulk', 'dsn']),
  deliveryState: z
    .enum(['queued', 'sending', 'sent', 'delivery_unknown', 'bounced', 'complained', 'cancelled'])
    .nullable(),
  occurredAt: z.string(),
  attachments: z.array(
    z.object({
      id: z.string().uuid(),
      filename: z.string(),
      mime: z.string(),
      sizeBytes: z.string(),
    }),
  ),
})
export type EmailMessageRecord = z.infer<typeof EmailMessageRecordSchema>

/**
 * The full frozen draft an approver is shown before authorizing a send. The
 * generic tool gate shows a 200-character redacted summary, which is not
 * informed consent for recipients, subject, body and blind copies.
 */
export const EmailDraftPreviewSchema = z.object({
  approvalId: z.string().uuid(),
  mailboxAddress: z.string(),
  to: z.array(z.string()),
  cc: z.array(z.string()),
  bcc: z.array(z.string()),
  subject: z.string(),
  text: z.string(),
  /** Bounded authorized file descriptors; absent on older attachment-free previews. */
  attachments: z.array(CommsMessageAttachmentSchema).max(MESSAGE_ATTACHMENT_LIMIT).optional(),
  /** Authorized draft HTML with inline MIME pictures mapped to browser-readable URLs. */
  html: z.string().optional(),
  replyReference: z.object({ occurredAt: z.string().datetime(), coveredCount: z.number().int().positive() }).optional(),
  coveredEmails: z.array(z.object({ id: z.string().uuid(), conversationId: z.string().uuid(), subject: z.string(),
    occurredAt: z.string().datetime(), replyTarget: z.boolean() })).optional(),
  /** Privileged sources the run consumed beyond its own mailbox and thread. */
  externalDisclosureSources: z.array(z.string()),
  status: z.enum(['pending', 'approved', 'rejected', 'expired', 'cancelled']),
  expiresAt: z.string(),
})
export type EmailDraftPreview = z.infer<typeof EmailDraftPreviewSchema>

/** The senders an agent accepts besides its own team, and those it never accepts. */
export const AgentMailboxSendersSchema = z.object({
  allowed: z.array(z.string()),
  blocked: z.array(z.string()),
})
export type AgentMailboxSenders = z.infer<typeof AgentMailboxSendersSchema>

/** An exact address or `@domain` on one of the two lists. */
export const AgentMailboxSenderBodySchema = z.object({
  list: z.enum(['allowed', 'blocked']),
  rule: z.string().trim().min(3).max(320),
})
export type AgentMailboxSenderBody = z.infer<typeof AgentMailboxSenderBodySchema>
