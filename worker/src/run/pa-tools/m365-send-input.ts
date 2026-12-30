import { EmailAttachmentIdsSchema } from '@nessie/schemas'
import { z } from 'zod'

import { DocumentIdsInputSchema, ForwardedAttachmentsInputSchema } from './email-attachments.js'
import { AccountOnlySchema } from './m365-mail-shared.js'

/** Freeze and dispatch the same closed set of Microsoft compose fields. */
export const M365DirectSendSchema = AccountOnlySchema.extend({
  attachmentIds: EmailAttachmentIdsSchema.optional(),
  bcc: z.array(z.string()).max(50).optional(),
  body: z.string().max(100_000),
  cc: z.array(z.string()).max(50).optional(),
  documentIds: DocumentIdsInputSchema.optional(),
  format: z.enum(['plain', 'rich']).optional(),
  forwardedAttachments: ForwardedAttachmentsInputSchema.optional(),
  inReplyTo: z.string().min(1).max(1_000).optional(),
  replyToThreadId: z.string().min(1).max(500).optional(),
  subject: z.string().max(500),
  to: z.array(z.string()).min(1).max(50),
}).strict()

export const M365SendSchema = M365DirectSendSchema.partial({ body: true, subject: true, to: true }).extend({
  draftId: z.string().uuid().optional(),
  expectedFingerprint: z.string().min(1).max(200).optional(),
}).strict().superRefine((input, ctx) => {
  if (!input.draftId && (!input.to?.length || input.subject === undefined || input.body === undefined)) {
    ctx.addIssue({ code: 'custom', message: 'Provide either draftId or to, subject, and body.' })
  }
})

export type M365SendInput = z.infer<typeof M365SendSchema>
