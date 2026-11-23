import { z } from 'zod'
import { CommsMessageAttachmentSchema } from './customer-comms.js'
import { MESSAGE_ATTACHMENT_LIMIT } from '@nessie/executor-protocol/messaging'

// Kept apart from `agent-email.ts` so the approval card's preview, which the
// admin's start-up script reads, does not carry the hosted-mailbox contracts
// and the signature settings behind them.
// docs/standards/build-and-release.md → "Hosted admin delivery and the bundle budget"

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
