import { z } from 'zod'

/** Immutable server-only mail authority, never accepted through generic card_post. */
export const MailComposeCardRecordSchema = z.object({
  source: z.enum(['gmail', 'mailbox']),
  accountId: z.string().uuid(),
  folder: z.string().min(1).max(500).optional(),
  threadId: z.string().min(1).max(500).optional(),
  inReplyTo: z.string().min(1).max(1000).refine((value) => !/[\r\n]/.test(value)).optional(),
  inReplyToUid: z.number().int().positive().max(0xffffffff).optional(),
  uidValidity: z.number().int().positive().max(0xffffffff).optional(),
}).strict().superRefine((value, ctx) => {
  if (value.source === 'gmail' && (value.folder || value.inReplyToUid || value.uidValidity)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Gmail replies do not use IMAP references.' })
  }
  if (value.inReplyToUid && value.folder && value.folder.toUpperCase() !== 'INBOX' && !value.uidValidity) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Folder replies require UIDVALIDITY.' })
  }
})
export type MailComposeCardRecord = z.infer<typeof MailComposeCardRecordSchema>
