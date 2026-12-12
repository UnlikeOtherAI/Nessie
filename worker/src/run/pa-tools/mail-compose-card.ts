import type { AgentCardSpec, MailPresentToolInput } from '@nessie/schemas'
import { EmailAttachmentIdsSchema } from '@nessie/schemas'
import { z } from 'zod'

import { DocumentIdsInputSchema, ForwardedAttachmentsInputSchema } from './email-attachments.js'
import { reviewUrlForMailPresentation } from './mail-presentation-reference.js'

const HeaderSchema = z.string().max(1000).refine(value => !/[\r\n]/u.test(value), 'Mail headers cannot contain a line break.')

export const MailComposeSchema = z.object({
  accountId: z.string().min(1).max(320).optional(),
  attachmentIds: EmailAttachmentIdsSchema.optional(),
  bcc: z.array(z.string().trim().min(3).max(320)).max(50).optional(),
  cc: z.array(z.string().trim().min(3).max(320)).max(50).optional(),
  connectionId: z.string().uuid().optional(),
  documentIds: DocumentIdsInputSchema.optional(),
  folder: z.string().trim().min(1).max(200).optional(),
  format: z.enum(['plain', 'rich']).optional(),
  forwardedAttachments: ForwardedAttachmentsInputSchema.optional(),
  inReplyTo: HeaderSchema.optional(),
  inReplyToUid: z.number().int().min(1).max(0xffffffff).optional(),
  replyAll: z.boolean().optional(),
  replyMessageId: z.string().min(1).max(500).optional(),
  source: z.enum(['gmail', 'mailbox']).default('mailbox'),
  subject: HeaderSchema.refine(value => value.length <= 500).optional(),
  text: z.string().max(100_000).optional(),
  threadId: z.string().min(1).max(500).optional(),
  to: z.array(z.string().trim().min(3).max(320)).max(50).optional(),
  uidValidity: z.number().int().min(1).max(0xffffffff).optional(),
}).strict().superRefine((input, context) => {
  if (input.accountId && input.connectionId && input.accountId !== input.connectionId) {
    context.addIssue({ code: 'custom', message: 'Choose one matching account reference.' })
  }
  if (input.source === 'gmail' && (input.connectionId || input.inReplyToUid || input.folder || input.uidValidity)) {
    context.addIssue({ code: 'custom', message: 'Gmail uses accountId and provider thread references.' })
  }
  if (input.inReplyToUid && !input.uidValidity) {
    context.addIssue({ code: 'custom', message: 'A reply UID needs its current UIDVALIDITY.' })
  }
  if (input.replyAll) {
    if (input.to || input.cc || input.bcc) {
      context.addIssue({ code: 'custom', message: 'Reply all derives recipients from the original; edit them in the reviewed card.' })
    }
    if (input.source === 'gmail' ? !input.threadId || !input.replyMessageId : !input.inReplyToUid) {
      context.addIssue({ code: 'custom', message: 'Reply all needs an exact Gmail thread/message or IMAP UID and epoch.' })
    }
  }
  if (input.replyMessageId && (input.source !== 'gmail' || !input.replyAll)) {
    context.addIssue({ code: 'custom', message: 'replyMessageId selects only a Gmail Reply all original.' })
  }
})

export const buildMailComposeCard = (
  input: z.infer<typeof MailComposeSchema>,
  pointer: MailPresentToolInput,
  attachments: readonly { filename: string; sizeBytes: number }[] = [],
): AgentCardSpec => ({
  actions: [
    { key: 'send', label: 'Send', style: 'primary', submits: true },
    { href: reviewUrlForMailPresentation(pointer), key: 'edit', label: 'Edit', collectsValues: true,
      style: 'secondary', submits: false },
    { key: 'cancel', label: 'Cancel', style: 'secondary', submits: false },
  ],
  blocks: [
    { type: 'input', key: 'to', label: 'To', input: 'text', default: input.to?.join(', ') ?? '', required: true },
    { type: 'input', key: 'cc', label: 'Cc', input: 'text', default: input.cc?.join(', ') ?? '' },
    { type: 'input', key: 'bcc', label: 'Bcc', input: 'text', default: input.bcc?.join(', ') ?? '' },
    { type: 'input', key: 'subject', label: 'Subject', input: 'text', default: input.subject ?? '', required: true },
    { type: 'input', key: 'body', label: 'Message', input: 'textarea', maxLength: 100_000,
      default: input.text ?? '', required: true },
    ...(attachments.length > 0
      ? [{
          type: 'text' as const,
          markdown: `Prepared files (${attachments.length}): ${attachments
            .map((file) => `${file.filename} (${file.sizeBytes} bytes)`).join(', ')}`,
        }]
      : []),
  ],
  schemaVersion: 1,
  service: { key: 'mail', label: 'Mail' },
  title: input.threadId || input.inReplyTo || input.inReplyToUid ? 'Reply by email' : 'Compose email',
})
