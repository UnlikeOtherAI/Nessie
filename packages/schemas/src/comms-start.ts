import { z } from 'zod'
import { ConnectedMailComposeInputSchema } from './connected-mail.js'

export const CommsConversationStartResultSchema = z.object({
  conversationId: z.string().uuid(), existing: z.boolean(), messageId: z.string().uuid().nullable(),
  deliveryState: z.string().nullable(),
})
export const CommsEmailStartInputSchema = z.object({
  endpointId: z.string().uuid(), to: ConnectedMailComposeInputSchema.shape.to.element,
  subject: ConnectedMailComposeInputSchema.shape.subject.pipe(z.string().trim().min(1)),
  body: ConnectedMailComposeInputSchema.shape.body,
  attachmentIds: ConnectedMailComposeInputSchema.shape.attachmentIds,
  idempotencyKey: z.string().uuid(),
}).strict()
