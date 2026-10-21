import { z } from 'zod'

export const CommsEmailDraftInputSchema = z.object({
  streamId: z.string().uuid(),
  inReplyToMessageId: z.string().uuid(),
  expectedRevision: z.number().int().positive(),
  expectedSendFenceRevision: z.number().int().positive(),
  body: z.string().max(100_000).default(''),
}).strict()

/** The reply context is frozen until the person sends or asks for another draft. */
export const CommsEmailDraftSchema = CommsEmailDraftInputSchema.extend({
  mailboxAddress: z.string(),
  to: z.array(z.string()).length(1),
  subject: z.string(),
  body: z.string().min(1).max(100_000),
}).strict()

export type CommsEmailDraftInput = z.infer<typeof CommsEmailDraftInputSchema>
export type CommsEmailDraft = z.infer<typeof CommsEmailDraftSchema>
